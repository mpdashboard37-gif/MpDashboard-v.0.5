const assert = require('node:assert/strict');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const {
    getDepartmentPerformance,
    InvalidDepartmentFilterError
} = require('./department-performance');

function createFixture() {
    const database = new DatabaseSync(':memory:');
    database.exec(`
        CREATE TABLE staff (id TEXT PRIMARY KEY, department TEXT);
        CREATE TABLE leads (id TEXT PRIMARY KEY, assigned_to TEXT, stage TEXT, status TEXT, created_at TEXT);
        CREATE TABLE bookings (id TEXT PRIMARY KEY, lead_id TEXT, status TEXT, total_amount REAL, booking_amount REAL);
        CREATE TABLE opportunities (id TEXT PRIMARY KEY, lead_id TEXT, status TEXT, stage TEXT, estimated_value REAL, created_at TEXT);
        CREATE TABLE proposals (id TEXT PRIMARY KEY, lead_id TEXT, status TEXT);
        CREATE TABLE follow_ups (id TEXT PRIMARY KEY, lead_id TEXT, due_at TEXT, status TEXT, task_status TEXT, task_completed_at TEXT, completed_at TEXT);
        CREATE TABLE surveys (id TEXT PRIMARY KEY, lead_id TEXT, survey_date TEXT, status TEXT);
        CREATE TABLE projects (id TEXT PRIMARY KEY, lead_id TEXT);
        CREATE TABLE installations (id TEXT PRIMARY KEY, project_id TEXT, status TEXT, completed_at TEXT);
        CREATE TABLE commissioning (id TEXT PRIMARY KEY, project_id TEXT, status TEXT, completed_at TEXT);
        CREATE TABLE payments (id TEXT PRIMARY KEY, project_id TEXT, total_amount REAL, paid_amount REAL);
    `);

    database.prepare('INSERT INTO staff (id, department) VALUES (?, ?)').run('staff-sales', 'Sales');
    database.prepare('INSERT INTO staff (id, department) VALUES (?, ?)').run('staff-admin', 'Administration');
    const insertLead = database.prepare('INSERT INTO leads (id, assigned_to, stage, status, created_at) VALUES (?, ?, ?, ?, ?)');
    insertLead.run('sales-converted', 'staff-sales', 'New', 'Active', '2026-03-10T09:00:00.000Z');
    insertLead.run('sales-open', 'staff-sales', 'Qualified', 'Active', '2026-03-11T09:00:00.000Z');
    insertLead.run('admin-converted', 'staff-admin', 'Converted', 'Active', '2026-03-12T09:00:00.000Z');
    insertLead.run('out-of-scope', 'staff-sales', 'New', 'Active', '2026-03-13T09:00:00.000Z');

    database.prepare('INSERT INTO bookings VALUES (?, ?, ?, ?, ?)').run('booking-sales', 'sales-converted', 'Confirmed', 1000, 200);
    database.prepare('INSERT INTO bookings VALUES (?, ?, ?, ?, ?)').run('booking-admin', 'admin-converted', 'Pending', 500, 50);
    database.prepare('INSERT INTO opportunities VALUES (?, ?, ?, ?, ?, ?)').run('opportunity-sales', 'sales-open', 'Active', 'Qualified', 2500, '2026-03-15T09:00:00.000Z');
    database.prepare('INSERT INTO opportunities VALUES (?, ?, ?, ?, ?, ?)').run('opportunity-out-of-scope', 'out-of-scope', 'Active', 'Qualified', 9000, '2026-03-15T09:00:00.000Z');
    database.prepare('INSERT INTO proposals VALUES (?, ?, ?)').run('proposal-sales', 'sales-converted', 'Draft');
    database.prepare('INSERT INTO proposals VALUES (?, ?, ?)').run('proposal-rejected', 'sales-open', 'Rejected');
    database.prepare('INSERT INTO proposals VALUES (?, ?, ?)').run('proposal-admin', 'admin-converted', 'Accepted');

    const insertFollowUp = database.prepare('INSERT INTO follow_ups VALUES (?, ?, ?, ?, ?, ?, ?)');
    insertFollowUp.run('follow-up-due', 'sales-converted', '2026-03-16T09:00:00.000Z', 'Pending', 'PENDING', null, null);
    insertFollowUp.run('follow-up-completed', 'sales-open', '2026-03-11T09:00:00.000Z', 'Completed', 'COMPLETED', '2026-03-18T09:00:00.000Z', '2026-03-18T09:00:00.000Z');
    insertFollowUp.run('follow-up-overdue', 'sales-open', '2026-02-01T09:00:00.000Z', 'Overdue', 'OVERDUE', null, null);
    database.prepare('INSERT INTO surveys VALUES (?, ?, ?, ?)').run('survey-scheduled', 'sales-converted', '2026-03-16', 'Scheduled');
    database.prepare('INSERT INTO surveys VALUES (?, ?, ?, ?)').run('survey-completed', 'admin-converted', '2026-03-17', 'Completed');

    database.prepare('INSERT INTO projects VALUES (?, ?)').run('project-sales', 'sales-converted');
    database.prepare('INSERT INTO projects VALUES (?, ?)').run('project-admin', 'admin-converted');
    const insertInstallation = database.prepare('INSERT INTO installations VALUES (?, ?, ?, ?)');
    insertInstallation.run('installation-pending', 'project-sales', 'Pending', null);
    insertInstallation.run('installation-progress', 'project-sales', 'In Progress', null);
    insertInstallation.run('installation-completed', 'project-admin', 'Completed', '2026-03-20T09:00:00.000Z');
    database.prepare('INSERT INTO commissioning VALUES (?, ?, ?, ?)').run('commissioning-pending', 'project-sales', 'Documentation Pending', null);
    database.prepare('INSERT INTO commissioning VALUES (?, ?, ?, ?)').run('commissioning-completed', 'project-admin', 'Completed', '2026-03-21T09:00:00.000Z');
    database.prepare('INSERT INTO payments VALUES (?, ?, ?, ?)').run('payment-sales', 'project-sales', 1200, 500);
    database.prepare('INSERT INTO payments VALUES (?, ?, ?, ?)').run('payment-admin', 'project-admin', 500, 500);

    database.exec('PRAGMA query_only = ON');
    return database;
}

const range = { startDate: '2026-03-01', endDate: '2026-03-31' };

test('aggregates only authorized lead IDs and returns department-level metrics without records', (context) => {
    const database = createFixture();
    context.after(() => database.close());

    const result = getDepartmentPerformance(
        database,
        ['sales-converted', 'sales-open', 'admin-converted'],
        'month',
        range,
        null,
        '2026-04-01T00:00:00.000Z'
    );

    assert.deepEqual(result.availableDepartments, ['Administration', 'Sales']);
    assert.deepEqual(result.period, { key: 'month', startDate: range.startDate, endDate: range.endDate });
    assert.equal(result.overall.sales.leadsCreatedInPeriod, 3);
    assert.equal(result.overall.sales.newLeadsInPeriod, 1);
    assert.equal(result.overall.sales.convertedLeadsFromPeriodCohort, 2);
    assert.equal(result.overall.sales.leadConversionRatePct, (2 / 3) * 100);
    assert.equal(result.overall.sales.openOpportunitiesCreatedInPeriod, 1);
    assert.equal(result.overall.sales.openPipelineValue, 2500);
    assert.equal(result.overall.sales.proposalsAsOfNow, 2);
    assert.equal(result.overall.sales.bookingsAsOfNow, 2);
    assert.equal(result.overall.sales.bookedContractValueAsOfNow, 1500);
    assert.equal(result.overall.sales.bookingAmountAsOfNow, 250);
    assert.equal(result.overall.followUps.dueInPeriod, 1);
    assert.equal(result.overall.followUps.completedInPeriod, 1);
    assert.equal(result.overall.followUps.overdueAsOfNow, 1);
    assert.equal(result.overall.surveys.activeForSurveyDatesInPeriod, 1);
    assert.equal(result.overall.surveys.completedForSurveyDatesInPeriod, 1);
    assert.equal(result.overall.installation.pendingAsOfNow, 1);
    assert.equal(result.overall.installation.inProgressAsOfNow, 1);
    assert.equal(result.overall.installation.completedInPeriod, 1);
    assert.equal(result.overall.commissioning.pendingAsOfNow, 1);
    assert.equal(result.overall.commissioning.completedInPeriod, 1);
    assert.equal(result.overall.finance.paidAmountRecordedAsOfNow, 1000);
    assert.equal(result.overall.finance.outstandingAmountAsOfNow, 700);
    assert.equal(result.byDepartment.some((entry) => entry.department === 'Operations'), false);
    assert.equal(JSON.stringify(result).includes('out-of-scope'), false);
    assert.equal(JSON.stringify(result).includes('customerName'), false);
});

test('filters by an actual authorized department and rejects unavailable labels', (context) => {
    const database = createFixture();
    context.after(() => database.close());

    const result = getDepartmentPerformance(database, ['sales-converted', 'sales-open'], 'month', range, 'Sales');
    assert.equal(result.filters.department, 'Sales');
    assert.equal(result.byDepartment.length, 1);
    assert.equal(result.overall.sales.leadsCreatedInPeriod, 2);
    assert.equal(result.overall.finance.paidAmountRecordedAsOfNow, 500);
    assert.throws(
        () => getDepartmentPerformance(database, ['sales-converted'], 'month', range, 'Administration'),
        InvalidDepartmentFilterError
    );
});

test('empty authorized scope returns zero supported metrics and no department labels', (context) => {
    const database = createFixture();
    context.after(() => database.close());

    const result = getDepartmentPerformance(database, [], 'all', range);
    assert.deepEqual(result.availableDepartments, []);
    assert.deepEqual(result.byDepartment, []);
    assert.equal(result.overall.sales.leadConversionRatePct, 0);
    assert.equal(result.overall.finance.paidAmountRecordedAsOfNow, 0);
    assert.equal(result.unsupportedMetrics.some((metric) => metric.key === 'customerSupportSla'), true);
});
