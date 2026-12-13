(function installSameTabInternalNavigation() {
    function isInternalNavigationTarget(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') return false;
        const value = rawUrl.trim();
        if (!value || value.startsWith('#') || value.startsWith('mailto:') || value.startsWith('tel:') || value.startsWith('javascript:')) return false;
        try {
            const parsed = new URL(value, window.location.href);
            return parsed.origin === window.location.origin;
        } catch (error) {
            return false;
        }
    }

    function normalizeInternalLinks() {
        document.querySelectorAll('a[href]').forEach((anchor) => {
            const href = anchor.getAttribute('href');
            if (isInternalNavigationTarget(href)) {
                anchor.setAttribute('target', '_self');
                anchor.removeAttribute('target');
            }
        });
    }

    document.addEventListener('click', (event) => {
        const anchor = event.target.closest('a[href]');
        if (!anchor) return;
        const href = anchor.getAttribute('href');
        if (!isInternalNavigationTarget(href)) return;
        event.preventDefault();
        anchor.setAttribute('target', '_self');
        window.location.assign(href);
    }, true);

    const originalOpen = window.open;
    window.open = function openWithSameTabGuard(url, target, features) {
        if (isInternalNavigationTarget(url)) {
            window.location.assign(url);
            return null;
        }
        return originalOpen.call(this, url, target, features);
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', normalizeInternalLinks, { once: true });
    } else {
        normalizeInternalLinks();
    }
})();

const LEGACY_TOKEN_KEY = 'solarflow_crm_api_token';
localStorage.removeItem(LEGACY_TOKEN_KEY);
sessionStorage.removeItem(LEGACY_TOKEN_KEY);

window.crmApi = {
    displayLeadNumber(value) {
        return /^INP-[0-9]{6}$/.test(String(value || '')) ? String(value) : 'Not available';
    },
    hasCurrentUser() {
        return Boolean(localStorage.getItem('solarflow_crm_current_user') || sessionStorage.getItem('solarflow_crm_current_user'));
    },
    async request(path, options = {}) {
        const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
        delete headers.Authorization;
        delete headers.authorization;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(path, { ...options, headers, credentials: 'same-origin', signal: options.signal || controller.signal });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) {
                const error = new Error(body.message || body.error || 'Unable to complete CRM request.');
                error.status = response.status;
                error.code = body.error || body.code || '';
                error.existingLead = body.existingLead || null;
                error.fields = Array.isArray(body.fields) ? body.fields : [];
                error.missing = Array.isArray(body.missing) ? body.missing : [];
                throw error;
            }
            return body;
        } finally {
            clearTimeout(timeout);
        }
    },
    getLeads(filters = {}) {
        const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined && value !== ''));
        return this.request(`/api/leads${params.toString() ? `?${params}` : ''}`).then((result) => ({ ...result, leads: (result.leads || []).map((lead) => ({ ...lead, leadNumber: this.displayLeadNumber(lead.leadNumber) })) }));
    },
    async previewLeadImport(file) {
        const response = await fetch('/api/lead-imports/preview', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
            body: file
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Unable to validate this spreadsheet.');
        return body;
    },
    startLeadImport(importId) {
        return this.request(`/api/lead-imports/${encodeURIComponent(importId)}/start`, { method: 'POST', body: JSON.stringify({}) });
    },
    getLeadImport(importId) {
        return this.request(`/api/lead-imports/${encodeURIComponent(importId)}`);
    },
    cancelLeadImportPreview(importId) {
        return this.request(`/api/lead-imports/${encodeURIComponent(importId)}`, { method: 'DELETE' });
    },
    async downloadLeadImportErrors(importId) {
        const response = await fetch(`/api/lead-imports/${encodeURIComponent(importId)}/errors`, { credentials: 'same-origin' });
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw new Error(body.error || 'Unable to download the error report.');
        }
        return response.blob();
    },
    getLead(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}`).then((result) => result.lead ? { ...result, lead: { ...result.lead, leadNumber: this.displayLeadNumber(result.lead.leadNumber) } } : result);
    },
    getProposals(filters = {}) {
        const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined && value !== ''));
        return this.request(`/api/proposals${params.toString() ? `?${params}` : ''}`).then((result) => ({ ...result, proposals: (result.proposals || []).map((proposal) => ({ ...proposal, leadNumber: this.displayLeadNumber(proposal.leadNumber) })) }));
    },
    getProposal(proposalId) {
        return this.request(`/api/proposals/${encodeURIComponent(proposalId)}`).then((result) => result.proposal ? { ...result, proposal: { ...result.proposal, leadNumber: this.displayLeadNumber(result.proposal.leadNumber) } } : result);
    },
    createProposal(proposal) {
        return this.request('/api/proposals', { method: 'POST', body: JSON.stringify(proposal) });
    },
    updateProposal(proposalId, proposal) {
        return this.request(`/api/proposals/${encodeURIComponent(proposalId)}`, { method: 'POST', body: JSON.stringify(proposal) });
    },
    deleteProposal(proposalId) {
        return this.request(`/api/proposals/${encodeURIComponent(proposalId)}`, { method: 'DELETE' });
    },
    duplicateProposal(proposalId) {
        return this.request(`/api/proposals/${encodeURIComponent(proposalId)}/duplicate`, { method: 'POST', body: JSON.stringify({}) });
    },
    async generateProposalPdf(proposalId) {
        const response = await fetch(`/api/proposals/${encodeURIComponent(proposalId)}/pdf`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
        });
        if (!response.ok) {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody.message || errorBody.error || 'Unable to generate the proposal PDF.');
        }
        const blob = await response.blob();
        if (!blob.size || blob.type !== 'application/pdf') throw new Error('The generated proposal PDF was empty or invalid.');
        const disposition = response.headers.get('Content-Disposition') || '';
        const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
        const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
        const downloadUrl = response.headers.get('X-CRM-File-URL');
        if (!downloadUrl || !response.headers.get('X-CRM-File-Id')) throw new Error('The generated proposal was not linked to a saved lead file.');
        return { blob, filename: encodedName ? decodeURIComponent(encodedName) : plainName || 'Proposal.pdf', downloadUrl };
    },
    sendProposal(proposalId) {
        return this.request(`/api/proposals/${encodeURIComponent(proposalId)}/send`, { method: 'POST', body: JSON.stringify({}) });
    },
    getLeadHistory(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/history`);
    },
    getLeadFiles(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/files`);
    },
    uploadLeadFiles(leadId, category, files) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/files`, { method: 'POST', body: JSON.stringify({ category, files }) });
    },
    deleteLeadFile(leadId, fileId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
    },
    leadAction(leadId, action, details = {}) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/actions`, { method: 'POST', body: JSON.stringify({ action, ...details }) });
    },
    completeStage(leadId, details = {}) {
        return this.leadAction(leadId, 'complete-stage', details);
    },
    updateLeadStage(leadId, stage) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/stage`, { method: 'POST', body: JSON.stringify({ stage }) });
    },
    getDashboard(period = 'all') {
        return this.request(`/api/dashboard?period=${encodeURIComponent(period)}`);
    },
    getDashboardAnalytics(period = 'all') {
        return this.request(`/api/dashboard/analytics?period=${encodeURIComponent(period)}`);
    },
    getDepartmentPerformance(period = 'all', department = '') {
        const params = new URLSearchParams({ period });
        if (department) params.set('department', department);
        return this.request(`/api/department-performance?${params.toString()}`);
    },
    getTasks() {
        return this.request('/api/tasks').then((result) => ({ ...result, tasks: (result.tasks || []).map((task) => ({ ...task, leadNumber: this.displayLeadNumber(task.leadNumber) })) }));
    },
    getSurveys(filters = {}) {
        const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined && value !== ''));
        return this.request(`/api/surveys${params.toString() ? `?${params}` : ''}`);
    },
    getSurvey(surveyId) {
        return this.request(`/api/surveys/${encodeURIComponent(surveyId)}`);
    },
    createSurvey(survey) {
        return this.request('/api/surveys', { method: 'POST', body: JSON.stringify(survey) });
    },
    updateSurvey(surveyId, changes) {
        return this.request(`/api/surveys/${encodeURIComponent(surveyId)}`, { method: 'PATCH', body: JSON.stringify(changes) });
    },
    getSurveyFiles(surveyId) {
        return this.request(`/api/surveys/${encodeURIComponent(surveyId)}/files`);
    },
    uploadSurveyFiles(surveyId, category, files) {
        return this.request(`/api/surveys/${encodeURIComponent(surveyId)}/files`, { method: 'POST', body: JSON.stringify({ category, files }) });
    },
    deleteSurveyFile(surveyId, fileId) {
        return this.request(`/api/surveys/${encodeURIComponent(surveyId)}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE' });
    },
    updateTask(taskId, changes) {
        return this.request(`/api/tasks/${encodeURIComponent(taskId)}`, { method: 'PATCH', body: JSON.stringify(changes) });
    },
    completeTask(taskId) {
        return this.request(`/api/tasks/${encodeURIComponent(taskId)}/complete`, { method: 'POST', body: JSON.stringify({}) });
    },
    closeTask(taskId, details) {
        return this.request(`/api/tasks/${encodeURIComponent(taskId)}/close`, { method: 'POST', body: JSON.stringify(details) });
    },
    rescheduleTask(taskId, details) {
        return this.request(`/api/tasks/${encodeURIComponent(taskId)}/reschedule`, { method: 'POST', body: JSON.stringify(details) });
    },
    search(query) {
        return this.request(`/api/search?q=${encodeURIComponent(query)}`);
    },
    getNotifications() {
        return this.request('/api/notifications');
    },
    markNotificationRead(notificationId) {
        return this.request(`/api/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'POST' });
    },
    markAllNotificationsRead() {
        return this.request('/api/notifications/read-all', { method: 'POST' });
    },
    getProfile() {
        return this.request('/api/profile');
    },
    updateProfile(changes) {
        return this.request('/api/profile', { method: 'PATCH', body: JSON.stringify(changes) });
    },
    changePassword(details) {
        return this.request('/api/profile/password', { method: 'POST', body: JSON.stringify(details) });
    },
    getCurrentUser() {
        return this.request('/api/auth/me');
    },
    getAssignableStaff() {
        return this.request('/api/staff/assignable');
    },
    getStaff() {
        return this.request('/api/staff');
    },
    getAccessRequests() {
        return this.request('/api/admin/access-requests');
    },
    getAccessRequest(requestId) {
        return this.request(`/api/admin/access-requests/${encodeURIComponent(requestId)}`);
    },
    approveAccessRequest(requestId) {
        return this.request(`/api/admin/access-requests/${encodeURIComponent(requestId)}/approve`, { method: 'POST', body: JSON.stringify({}) });
    },
    rejectAccessRequest(requestId, reason = '') {
        return this.request(`/api/admin/access-requests/${encodeURIComponent(requestId)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
    },
    createStaff(staff) {
        return this.request('/api/staff', { method: 'POST', body: JSON.stringify(staff) });
    },
    updateStaff(staffId, changes) {
        return this.request(`/api/staff/${encodeURIComponent(staffId)}`, { method: 'PATCH', body: JSON.stringify(changes) });
    },
    deleteStaff(staffId) {
        return this.request(`/api/staff/${encodeURIComponent(staffId)}`, { method: 'DELETE' });
    },
    updateLead(leadId, changes) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}`, { method: 'PATCH', body: JSON.stringify(changes) });
    },
    deleteLead(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}`, { method: 'DELETE' });
    },
    convertLead(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/convert`, { method: 'POST', body: JSON.stringify({}) });
    },
    toggleLeadFollow(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/follow`, { method: 'POST', body: JSON.stringify({}) });
    },
    addFollowUp(leadId, followUp) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/follow-ups`, { method: 'POST', body: JSON.stringify(followUp) });
    },
    assignLead(leadId, assignedTo) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/assignment`, { method: 'POST', body: JSON.stringify({ assignedTo }) });
    },
    completeFollowUp(followUpId, details) {
        return this.request(`/api/follow-ups/${encodeURIComponent(followUpId)}/complete`, { method: 'POST', body: JSON.stringify(details) });
    },
    saveSurvey(leadId, survey) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/survey`, { method: 'POST', body: JSON.stringify(survey) });
    },
    getAudit(leadId) {
        return this.request(`/api/leads/${encodeURIComponent(leadId)}/audit`);
    },
    getInventoryDashboard() {
        return this.request('/api/inventory/dashboard');
    },
    getInventoryItems() {
        return this.request('/api/inventory/items');
    },
    createInventoryItem(item) {
        return this.request('/api/inventory/items', { method: 'POST', body: JSON.stringify(item) });
    },
    stockIn(details) {
        return this.request('/api/inventory/stock-in', { method: 'POST', body: JSON.stringify(details) });
    },
    stockOut(details) {
        return this.request('/api/inventory/stock-out', { method: 'POST', body: JSON.stringify(details) });
    },
    getInventoryHistory() {
        return this.request('/api/inventory/history');
    },
    getMaterialRequests() {
        return this.request('/api/inventory/material-requests');
    },
    createMaterialRequest(details) {
        return this.request('/api/inventory/material-requests', { method: 'POST', body: JSON.stringify(details) });
    },
    updateMaterialRequest(requestId, changes) {
        return this.request(`/api/inventory/material-requests/${encodeURIComponent(requestId)}`, { method: 'PATCH', body: JSON.stringify(changes) });
    }
};
