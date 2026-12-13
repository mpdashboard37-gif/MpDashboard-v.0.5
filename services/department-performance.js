const DEPARTMENT_EXPRESSION = "NULLIF(TRIM(owner.department), '')";

const UNSUPPORTED_METRICS = [
    { key: 'customerSupportSla', reason: 'The CRM does not track support tickets or support SLA events.' },
    { key: 'customerSatisfaction', reason: 'The CRM does not store customer satisfaction ratings.' },
    { key: 'firstResponseTime', reason: 'The CRM does not store support-ticket response timestamps.' },
    { key: 'salesQuotaAttainment', reason: 'The CRM does not store sales quotas or targets.' },
    { key: 'installationOnTimeRate', reason: 'The CRM does not define an installation target date or schedule SLA.' },
    { key: 'commissioningQualityScore', reason: 'The CRM does not store QA scores, punch lists, or inspection audit results.' }
];

class InvalidDepartmentFilterError extends Error {
    constructor() {
        super('Select a department available within your authorized lead scope.');
        this.name = 'InvalidDepartmentFilterError';
    }
}

function createMetrics() {
    return {
        sales: {
            leadsCreatedInPeriod: 0,
            newLeadsInPeriod: 0,
            convertedLeadsFromPeriodCohort: 0,
            leadConversionRatePct: 0,
            openOpportunitiesCreatedInPeriod: 0,
            openPipelineValue: 0,
            proposalsAsOfNow: 0,
            bookingsAsOfNow: 0,
            bookedContractValueAsOfNow: 0,
            bookingAmountAsOfNow: 0
        },
        followUps: {
            dueInPeriod: 0,
            completedInPeriod: 0,
            overdueAsOfNow: 0
        },
        surveys: {
            activeForSurveyDatesInPeriod: 0,
            completedForSurveyDatesInPeriod: 0
        },
        installation: {
            pendingAsOfNow: 0,
            inProgressAsOfNow: 0,
            completedInPeriod: 0
        },
        commissioning: {
            pendingAsOfNow: 0,
            completedInPeriod: 0
        },
        finance: {
            paidAmountRecordedAsOfNow: 0,
            outstandingAmountAsOfNow: 0
        }
    };
}

function bucketKey(department) {
    return department === null ? '\u0000' : String(department);
}

function setConversionRate(metrics) {
    const leads = metrics.sales.leadsCreatedInPeriod;
    metrics.sales.leadConversionRatePct = leads
        ? (metrics.sales.convertedLeadsFromPeriodCohort / leads) * 100
        : 0;
}

function addRowValue(metrics, path, value) {
    const [section, key] = path.split('.');
    metrics[section][key] = Number(value || 0);
}

function getDepartmentPerformance(database, leadIds, period, range, requestedDepartment = null, generatedAt = new Date().toISOString()) {
    if (!Array.isArray(leadIds)) throw new TypeError('Authorized lead identifiers are required.');
    if (!range || !range.startDate || !range.endDate) throw new TypeError('A validated dashboard date range is required.');

    const ids = leadIds.map((id) => String(id));
    const placeholders = ids.length ? ids.map(() => '?').join(', ') : "''";
    const departmentRows = database.prepare(`
        SELECT DISTINCT ${DEPARTMENT_EXPRESSION} AS department
        FROM leads l
        LEFT JOIN staff owner ON owner.id = l.assigned_to
        WHERE l.id IN (${placeholders})
        ORDER BY department COLLATE NOCASE
    `).all(...ids);
    const allBuckets = [...new Set(departmentRows.map((row) => row.department === null ? null : String(row.department)))];
    const availableDepartments = allBuckets.filter((value) => value !== null);
    if (requestedDepartment !== null && !availableDepartments.includes(requestedDepartment)) {
        throw new InvalidDepartmentFilterError();
    }

    const buckets = requestedDepartment === null
        ? allBuckets.sort((left, right) => left === null ? 1 : right === null ? -1 : left.localeCompare(right))
        : [requestedDepartment];
    const metricsByDepartment = new Map(buckets.map((department) => [bucketKey(department), createMetrics()]));
    const departmentClause = requestedDepartment === null ? '' : ` AND ${DEPARTMENT_EXPRESSION} = ?`;
    const scopeParams = requestedDepartment === null ? [] : [requestedDepartment];

    function queryGroups(selectSql, fromSql, options = {}) {
        const where = [`l.id IN (${placeholders})`];
        const params = [...(options.selectParams || []), ...ids];
        if (options.dateColumn) {
            where.push(`date(${options.dateColumn}) BETWEEN ? AND ?`);
            params.push(range.startDate, range.endDate);
        }
        where.push(...(options.extraWhere || []));
        if (requestedDepartment !== null) params.push(...scopeParams);
        const rows = database.prepare(`
            SELECT ${DEPARTMENT_EXPRESSION} AS department, ${selectSql}
            FROM ${fromSql}
            WHERE ${where.join(' AND ')}${departmentClause}
            GROUP BY ${DEPARTMENT_EXPRESSION}
        `).all(...params);
        return rows;
    }

    function applyRows(rows, fields) {
        for (const row of rows) {
            const metrics = metricsByDepartment.get(bucketKey(row.department));
            if (!metrics) continue;
            for (const [column, path] of fields) addRowValue(metrics, path, row[column]);
        }
    }

    applyRows(queryGroups(`
        COUNT(*) AS leadsCreatedInPeriod,
        SUM(CASE WHEN l.stage = 'New' AND l.status = 'Active' THEN 1 ELSE 0 END) AS newLeadsInPeriod,
        SUM(CASE WHEN
            EXISTS (
                SELECT 1 FROM bookings b
                WHERE b.lead_id = l.id AND lower(b.status) = 'confirmed'
            )
            OR lower(COALESCE(l.status, '')) IN ('won', 'closed', 'converted')
            OR lower(COALESCE(l.stage, '')) IN ('won', 'closed', 'converted')
            OR EXISTS (
                SELECT 1 FROM opportunities o
                WHERE o.lead_id = l.id
                  AND (
                      lower(COALESCE(o.status, '')) IN ('won', 'closed', 'converted')
                      OR lower(COALESCE(o.stage, '')) IN ('won', 'closed', 'converted')
                  )
            )
            THEN 1 ELSE 0 END
        ) AS convertedLeadsFromPeriodCohort
    `, 'leads l LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        dateColumn: 'l.created_at'
    }), [
        ['leadsCreatedInPeriod', 'sales.leadsCreatedInPeriod'],
        ['newLeadsInPeriod', 'sales.newLeadsInPeriod'],
        ['convertedLeadsFromPeriodCohort', 'sales.convertedLeadsFromPeriodCohort']
    ]);

    applyRows(queryGroups(`
        COUNT(*) AS openOpportunitiesCreatedInPeriod,
        COALESCE(SUM(o.estimated_value), 0) AS openPipelineValue
    `, 'opportunities o JOIN leads l ON l.id = o.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        dateColumn: 'o.created_at',
        extraWhere: ["o.status = 'Active'", "o.stage NOT IN ('Won', 'Lost')"]
    }), [
        ['openOpportunitiesCreatedInPeriod', 'sales.openOpportunitiesCreatedInPeriod'],
        ['openPipelineValue', 'sales.openPipelineValue']
    ]);

    applyRows(queryGroups(`
        COUNT(*) AS proposalsAsOfNow
    `, 'proposals p JOIN leads l ON l.id = p.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        extraWhere: ["p.status NOT IN ('Rejected', 'Expired')"]
    }), [
        ['proposalsAsOfNow', 'sales.proposalsAsOfNow']
    ]);

    applyRows(queryGroups(`
        COUNT(*) AS bookingsAsOfNow,
        COALESCE(SUM(b.total_amount), 0) AS bookedContractValueAsOfNow,
        COALESCE(SUM(b.booking_amount), 0) AS bookingAmountAsOfNow
    `, 'bookings b JOIN leads l ON l.id = b.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to'), [
        ['bookingsAsOfNow', 'sales.bookingsAsOfNow'],
        ['bookedContractValueAsOfNow', 'sales.bookedContractValueAsOfNow'],
        ['bookingAmountAsOfNow', 'sales.bookingAmountAsOfNow']
    ]);

    applyRows(queryGroups(`
        SUM(CASE WHEN
            date(f.due_at) BETWEEN ? AND ?
            AND f.status IN ('Pending', 'Scheduled', 'Overdue')
            AND f.task_status NOT IN ('COMPLETED', 'CANCELLED')
            AND l.stage NOT IN ('Lost', 'Completed')
            THEN 1 ELSE 0 END
        ) AS dueInPeriod,
        SUM(CASE WHEN
            date(COALESCE(f.task_completed_at, f.completed_at)) BETWEEN ? AND ?
            AND (f.task_status = 'COMPLETED' OR f.status = 'Completed')
            THEN 1 ELSE 0 END
        ) AS completedInPeriod,
        SUM(CASE WHEN f.status = 'Overdue' THEN 1 ELSE 0 END) AS overdueAsOfNow
    `, 'follow_ups f JOIN leads l ON l.id = f.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        selectParams: [range.startDate, range.endDate, range.startDate, range.endDate]
    }), [
        ['dueInPeriod', 'followUps.dueInPeriod'],
        ['completedInPeriod', 'followUps.completedInPeriod'],
        ['overdueAsOfNow', 'followUps.overdueAsOfNow']
    ]);

    applyRows(queryGroups(`
        SUM(CASE WHEN s.status IN ('Scheduled', 'Assigned', 'In Progress', 'Rescheduled') THEN 1 ELSE 0 END) AS activeForSurveyDatesInPeriod,
        SUM(CASE WHEN s.status = 'Completed' THEN 1 ELSE 0 END) AS completedForSurveyDatesInPeriod
    `, 'surveys s JOIN leads l ON l.id = s.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        dateColumn: 's.survey_date'
    }), [
        ['activeForSurveyDatesInPeriod', 'surveys.activeForSurveyDatesInPeriod'],
        ['completedForSurveyDatesInPeriod', 'surveys.completedForSurveyDatesInPeriod']
    ]);

    applyRows(queryGroups(`
        SUM(CASE WHEN i.status = 'Pending' THEN 1 ELSE 0 END) AS pendingAsOfNow,
        SUM(CASE WHEN i.status = 'In Progress' THEN 1 ELSE 0 END) AS inProgressAsOfNow,
        SUM(CASE WHEN date(i.completed_at) BETWEEN ? AND ? THEN 1 ELSE 0 END) AS completedInPeriod
    `, 'installations i JOIN projects p ON p.id = i.project_id JOIN leads l ON l.id = p.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        selectParams: [range.startDate, range.endDate]
    }), [
        ['pendingAsOfNow', 'installation.pendingAsOfNow'],
        ['inProgressAsOfNow', 'installation.inProgressAsOfNow'],
        ['completedInPeriod', 'installation.completedInPeriod']
    ]);

    applyRows(queryGroups(`
        SUM(CASE WHEN c.status <> 'Completed' THEN 1 ELSE 0 END) AS pendingAsOfNow,
        SUM(CASE WHEN date(c.completed_at) BETWEEN ? AND ? THEN 1 ELSE 0 END) AS completedInPeriod
    `, 'commissioning c JOIN projects p ON p.id = c.project_id JOIN leads l ON l.id = p.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to', {
        selectParams: [range.startDate, range.endDate]
    }), [
        ['pendingAsOfNow', 'commissioning.pendingAsOfNow'],
        ['completedInPeriod', 'commissioning.completedInPeriod']
    ]);

    applyRows(queryGroups(`
        COALESCE(SUM(pay.paid_amount), 0) AS paidAmountRecordedAsOfNow,
        COALESCE(SUM(pay.total_amount - pay.paid_amount), 0) AS outstandingAmountAsOfNow
    `, 'payments pay JOIN projects p ON p.id = pay.project_id JOIN leads l ON l.id = p.lead_id LEFT JOIN staff owner ON owner.id = l.assigned_to'), [
        ['paidAmountRecordedAsOfNow', 'finance.paidAmountRecordedAsOfNow'],
        ['outstandingAmountAsOfNow', 'finance.outstandingAmountAsOfNow']
    ]);

    const overall = createMetrics();
    for (const metrics of metricsByDepartment.values()) {
        for (const section of ['sales', 'followUps', 'surveys', 'installation', 'commissioning', 'finance']) {
            for (const key of Object.keys(metrics[section])) {
                if (key === 'leadConversionRatePct') continue;
                overall[section][key] += metrics[section][key];
            }
        }
    }
    setConversionRate(overall);
    for (const metrics of metricsByDepartment.values()) setConversionRate(metrics);

    return {
        generatedAt,
        period: {
            key: period,
            startDate: range.startDate,
            endDate: range.endDate
        },
        filters: {
            department: requestedDepartment
        },
        availableDepartments,
        overall,
        byDepartment: buckets.map((department) => ({
            department,
            metrics: metricsByDepartment.get(bucketKey(department))
        })),
        unsupportedMetrics: UNSUPPORTED_METRICS.map((metric) => ({ ...metric }))
    };
}

module.exports = {
    getDepartmentPerformance,
    InvalidDepartmentFilterError
};
