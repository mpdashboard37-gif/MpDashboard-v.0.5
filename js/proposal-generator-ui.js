(() => {
    const formElement = document.getElementById('proposalForm');
    const customerFields = document.getElementById('customerFields');
    const previewPaper = document.getElementById('proposalPreviewPaper');
    if (!formElement || !customerFields || !previewPaper) {
        throw new Error('The proposal editor is missing required customer or preview elements.');
    }

    const formValue = (name) => formElement.elements.namedItem(name)?.value ?? '';
    const setFormValue = (name, value) => {
        const field = formElement.elements.namedItem(name);
        if (field) field.value = value ?? '';
    };
    const safeText = (value, fallback = 'To be confirmed') => String(value ?? '').trim() || fallback;
    const escaped = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[character]);
    const currency = (value) => money(Number(value || 0));
    const scheduleRows = () => [...document.querySelectorAll('#paymentScheduleRows > div')].map((row) => ({
        label: row.querySelector('[data-milestone-label]').value.trim(),
        type: row.querySelector('[data-milestone-type]').value,
        value: Number(row.querySelector('[data-milestone-value]').value),
        isBooking: row.querySelector('[data-milestone-booking]').checked
    }));

    function customerDefaults(lead) {
        const details = lead?.details || {};
        return {
            customerName: lead?.customerName || '',
            contactNumber: lead?.mobileNumber || '',
            email: lead?.email || '',
            address: details.address || lead?.location || ''
        };
    }

    function renderEditableCustomer(lead, preservedValues = null) {
        const leadId = lead?.leadId || '';
        const preserveValues = leadId && customerFields.dataset.leadId === leadId;
        const previous = preserveValues
            ? preservedValues || Object.fromEntries(['customerName', 'contactNumber', 'email', 'address'].map((name) => [
                name, formElement.elements.namedItem(name)?.value || ''
            ]))
            : customerDefaults(lead);
        customerFields.dataset.leadId = leadId;
        customerFields.innerHTML = [
            ['Customer Name', 'customerName', 'text', 'Customer name', true, '160'],
            ['Phone', 'contactNumber', 'tel', 'Phone number', true, '40'],
            ['Email', 'email', 'email', 'Customer email', false, '254'],
            ['Address', 'address', 'textarea', 'Project address', false, '500']
        ].map(([label, name, type, placeholder, required, maxLength]) => {
            const value = escaped(previous[name]);
            const control = type === 'textarea'
                ? `<textarea class="field" name="${name}" maxlength="${maxLength}" rows="2" placeholder="${placeholder}">${value}</textarea>`
                : `<input class="field" name="${name}" type="${type}" maxlength="${maxLength}" value="${value}" placeholder="${placeholder}" ${required ? 'required' : ''}>`;
            return `<label><span class="label">${label}</span>${control}</label>`;
        }).join('');
    }

    function projectDefaults(lead) {
        const details = lead?.details || {};
        return {
            projectLocation: details.projectLocation || details.siteLocation || details.address || lead?.location || '',
            roofType: details.roofType || details.roofInformation || lead?.roofAvailable || lead?.propertyType || '',
            connectionType: details.connectionType || details.electricityConnection || details.connectionPhase || ''
        };
    }

    function dateLabel(dateValue, days) {
        const date = new Date(`${dateValue || ''}T00:00:00Z`);
        const validity = Number(days);
        if (Number.isNaN(date.getTime()) || !Number.isInteger(validity) || validity < 1) return 'To be confirmed';
        date.setUTCDate(date.getUTCDate() + validity);
        return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
    }

    function renderPreview() {
        const selectedLead = state.leads.find((lead) => lead.leadId === formValue('leadId'));
        const details = {
            projectLocation: formValue('projectLocation'),
            roofType: formValue('roofType'),
            connectionType: formValue('connectionType')
        };
        const componentNames = [
            ['Solar panels', 'solarPanels'],
            ['Inverter', 'inverter'],
            ['Structure', 'structure'],
            ['ACDB / DCDB', 'acdbDcdb'],
            ['Earthing', 'earthing'],
            ['Cables', 'cables'],
            ['Installation', 'installation'],
            ['Additional charges', 'otherCharges']
        ];
        const subtotal = componentNames.reduce((total, [, key]) => total + Number(formValue(key) || 0), 0);
        const gst = Number(formValue('gst') || 0);
        const discount = Number(formValue('discount') || 0);
        const gross = subtotal + gst;
        const finalAmount = Math.max(0, gross - discount);
        const subsidy = Number(formValue('subsidy') || 0);
        const capacity = formValue('systemCapacity');
        const panels = formValue('panelCount');
        const panelWattage = formValue('panelWattage');
        const schedule = scheduleRows();
        const percentageTotal = schedule.reduce((total, item) => total + (item.type === 'percentage' ? item.value : 0), 0);
        const scheduleMarkup = schedule.length
            ? schedule.map((item) => {
                const amount = item.type === 'percentage'
                    ? Math.round(finalAmount * 100 * item.value / 100) / 100
                    : item.value;
                const amountLabel = item.type === 'percentage' ? `${item.value}% · ${currency(amount)}` : currency(amount);
                return `<div class="proposal-preview-line"><span>${escaped(item.label || 'Payment milestone')}${item.isBooking ? ' · Booking' : ''}</span><strong>${escaped(amountLabel)}</strong></div>`;
            }).join('')
            : `<p class="text-[9px] leading-4 text-slate-600">${escaped(formValue('paymentTerms') || 'Payment terms to be agreed')}${formValue('bookingAmount') ? ` · Advance ${escaped(currency(formValue('bookingAmount')))}` : ''}</p>`;
        const paymentStatus = schedule.length && schedule.every((item) => item.type === 'percentage')
            && percentageTotal !== 100
            ? `<p class="mt-1 text-[8px] font-semibold text-amber-700">Percentage milestones currently total ${escaped(percentageTotal)}%; use 100% where the schedule is percentage-based.</p>`
            : '';
        const systemPrice = Number(formValue('solarPanels') || 0) + Number(formValue('inverter') || 0);
        const structureCost = Number(formValue('structure') || 0);
        const additionalCharges = ['acdbDcdb', 'earthing', 'cables', 'installation', 'otherCharges']
            .reduce((total, key) => total + Number(formValue(key) || 0), 0);
        const rowsMarkup = [
            ['System price', systemPrice],
            ['Structure cost', structureCost],
            ['Additional charges', additionalCharges]
        ].map(([label, amount]) => (
            `<div class="proposal-preview-line"><span>${label}</span><strong>${escaped(currency(amount))}</strong></div>`
        )).join('');
        const customer = customerDefaults(selectedLead);
        const validity = Number(formValue('validityDays') || 0);
        const proposalNumber = state.current?.proposalNumber || 'Assigned when saved';
        const date = formValue('proposalDate');
        const dateDisplay = date ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)) : 'To be confirmed';

        previewPaper.innerHTML = `
            <header class="flex items-center justify-between gap-2 border-b-2 border-[#f58220] pb-2">
                <div class="flex items-center gap-2">
                    <img class="proposal-preview-brand" src="assets/inpace-power-logo.jpeg" alt="Inpace Power logo">
                    <div><p class="text-[10px] font-extrabold uppercase tracking-wide text-[#102d50]">Inpace Power</p><p class="text-[7px] text-slate-500">Pvt Ltd · Solar Proposal</p></div>
                </div>
                <span class="rounded bg-[#102d50] px-2 py-1 text-[8px] font-bold text-white">PROPOSAL</span>
            </header>
            <div class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                <div><p class="proposal-preview-label">Proposal no.</p><p class="proposal-preview-value">${escaped(proposalNumber)}</p></div>
                <div><p class="proposal-preview-label">Date</p><p class="proposal-preview-value">${escaped(dateDisplay)}</p></div>
                <div><p class="proposal-preview-label">Valid until</p><p class="proposal-preview-value">${escaped(dateLabel(date, validity))}</p></div>
                <div><p class="proposal-preview-label">System</p><p class="proposal-preview-value">${escaped(safeText(formValue('systemType'), 'Not selected'))} · ${escaped(capacity || '—')} kWp</p></div>
            </div>
            <hr class="proposal-preview-rule my-2">
            <section>
                <p class="proposal-preview-label">Prepared for</p>
                <p class="mt-1 text-[11px] font-bold text-[#102d50]">${escaped(safeText(formValue('customerName') || customer.customerName))}</p>
                <p class="proposal-preview-value">${escaped(safeText(formValue('contactNumber') || customer.contactNumber, 'Phone not provided'))}${formValue('email') || customer.email ? ` · ${escaped(formValue('email') || customer.email)}` : ''}</p>
                <p class="proposal-preview-value">${escaped(safeText(formValue('address') || customer.address))}</p>
                <p class="proposal-preview-value">${escaped(safeText(details.projectLocation, 'Project location not confirmed'))}</p>
            </section>
            <section class="mt-2 rounded border border-slate-200 bg-slate-50 p-2">
                <p class="proposal-preview-label">Project introduction</p>
                <p class="mt-1 text-[9px] leading-4">A proposed ${escaped(capacity || '—')} kWp ${escaped(formValue('systemType') || 'solar')} system for ${escaped(safeText(formValue('customerName') || customer.customerName, 'the customer'))} at ${escaped(safeText(details.projectLocation, 'the selected project location'))}. Site and connection details are subject to final verification.</p>
            </section>
            <section class="mt-2">
                <p class="proposal-preview-label mb-1">System specifications</p>
                <div class="grid grid-cols-2 gap-x-2 gap-y-1">
                    <p class="proposal-preview-value">Panel: ${escaped(safeText(formValue('panelBrand'), 'Not selected'))} ${escaped(panelWattage || '—')} Wp × ${escaped(panels || '—')}</p>
                    <p class="proposal-preview-value">Inverter: ${escaped(safeText(formValue('inverterBrand'), 'Not selected'))} · ${escaped(formValue('inverterCapacity') || '—')} kW</p>
                    <p class="proposal-preview-value">Roof: ${escaped(safeText(details.roofType))}</p>
                    <p class="proposal-preview-value">Connection: ${escaped(safeText(details.connectionType))}</p>
                    <p class="proposal-preview-value">Structure: ${escaped(safeText(formValue('structureType')))}</p>
                    <p class="proposal-preview-value">Net metering: ${formElement.elements.namedItem('netMetering')?.checked ? 'Required' : 'Not selected'}</p>
                </div>
            </section>
            <section class="mt-2">
                <p class="proposal-preview-label mb-1">Pricing breakdown</p>
                ${rowsMarkup}
                <div class="proposal-preview-line border-t border-slate-300 font-semibold"><span>Subtotal</span><strong>${escaped(currency(subtotal))}</strong></div>
                <div class="proposal-preview-line"><span>GST (configured rate)</span><strong>${escaped(currency(gst))}</strong></div>
                ${discount ? `<div class="proposal-preview-line"><span>Discount</span><strong>−${escaped(currency(discount))}</strong></div>` : ''}
                ${subsidy ? `<div class="proposal-preview-line"><span>Estimated subsidy benefit</span><strong>${escaped(currency(subsidy))}</strong></div>` : ''}
                <div class="proposal-preview-total mt-1 flex items-center justify-between gap-2"><strong class="text-[9px] uppercase">Total project cost</strong><strong class="text-[12px]">${escaped(currency(finalAmount))}</strong></div>
            </section>
            <section class="mt-2">
                <p class="proposal-preview-label mb-1">Payment schedule</p>
                ${scheduleMarkup}
                ${paymentStatus}
            </section>
            <footer class="proposal-preview-footer">
                <p class="font-bold text-[#102d50]">Inpace Power Pvt Ltd</p>
                <p>Proposal values and site details are subject to the approved scope and applicable terms. Any subsidy is subject to official approval.</p>
            </footer>`;
    }

    function fillProjectFields(proposal = {}, lead = null) {
        const projectDetails = proposal.projectDetails || proposal.pricing?.projectDetails || {};
        const defaults = projectDefaults(lead);
        ['projectLocation', 'roofType', 'connectionType'].forEach((name) => {
            const value = projectDetails[name] !== undefined ? projectDetails[name] : defaults[name];
            setFormValue(name, value);
        });
    }

    const originalCustomer = customer;
    customer = function renderCustomerDetails(lead) {
        const sameLead = lead?.leadId && customerFields.dataset.leadId === lead.leadId;
        const preservedValues = sameLead
            ? Object.fromEntries(['customerName', 'contactNumber', 'email', 'address'].map((name) => [
                name, formElement.elements.namedItem(name)?.value || ''
            ]))
            : null;
        originalCustomer(lead);
        renderEditableCustomer(lead, preservedValues);
    };

    const originalFill = fill;
    fill = function fillEditableProposal(proposal = {}, lead = null) {
        originalFill(proposal, lead);
        const defaults = customerDefaults(lead);
        ['customerName', 'contactNumber', 'email', 'address'].forEach((name) => {
            setFormValue(name, proposal[name] !== undefined && proposal[name] !== null ? proposal[name] : defaults[name]);
        });
        fillProjectFields(proposal, lead);
        renderPreview();
    };

    const originalForm = form;
    form = async function openProposalEditor(id = '', leadId = '') {
        await originalForm(id, leadId);
        const selectedId = leadId || state.current?.leadId || document.getElementById('leadSelect').value;
        const lead = state.leads.find((item) => item.leadId === selectedId) || null;
        if (selectedId) document.getElementById('leadSelect').value = selectedId;
        if (!id && lead) {
            customer(lead);
            fillProjectFields({}, lead);
            const defaults = customerDefaults(lead);
            ['customerName', 'contactNumber', 'email', 'address'].forEach((name) => {
                if (!formValue(name)) setFormValue(name, defaults[name]);
            });
        }
        renderPreview();
    };

    function recalculatePanelCount() {
        const capacity = Number(formValue('systemCapacity'));
        const wattage = Number(formValue('panelWattage'));
        if (!(capacity > 0) || !(wattage > 0)) return;
        const calculatedCount = Math.ceil(capacity * 1000 / wattage);
        const panelCount = formElement.elements.namedItem('panelCount');
        if (panelCount.value === String(calculatedCount)) return;
        panelCount.value = String(calculatedCount);
        panelCount.dispatchEvent(new Event('input', { bubbles: true }));
        panelCount.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function openPreview() {
        const content = `<div class="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4"><div><p class="text-xs font-bold uppercase tracking-wide text-slate-500">A4 proposal preview</p><h2 class="text-lg font-bold text-slate-900">Review current proposal</h2></div><button type="button" data-close class="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold">Close</button></div><div class="max-h-[82vh] overflow-y-auto bg-slate-100 p-4 sm:p-8"><article class="proposal-preview-paper proposal-preview-paper--expanded">${previewPaper.innerHTML}</article></div>`;
        modal(content);
    }

    formElement.addEventListener('input', renderPreview);
    formElement.addEventListener('change', renderPreview);
    document.getElementById('leadSelect').addEventListener('change', () => {
        const lead = state.leads.find((item) => item.leadId === document.getElementById('leadSelect').value);
        if (!lead) {
            fillProjectFields({}, null);
            renderPreview();
            return;
        }
        if (!state.current) fillProjectFields({}, lead);
    });
    ['systemCapacity', 'panelWattage'].forEach((name) => {
        formElement.elements.namedItem(name).addEventListener('input', recalculatePanelCount);
        formElement.elements.namedItem(name).addEventListener('change', recalculatePanelCount);
    });
    document.getElementById('panelModelSelect').addEventListener('change', () => setTimeout(recalculatePanelCount, 0));
    document.getElementById('expandProposalPreview').addEventListener('click', openPreview);
    document.getElementById('previewButton').onclick = (event) => {
        event.preventDefault();
        renderPreview();
        openPreview();
    };

    const previewObserver = new MutationObserver(renderPreview);
    ['subtotal', 'grossAmount', 'discountAmount', 'finalAmount', 'netInvestment', 'pricingSource', 'proposalNumberHint'].forEach((id) => {
        const target = document.getElementById(id);
        if (target) previewObserver.observe(target, { childList: true, characterData: true, subtree: true });
    });

    document.querySelectorAll('.proposal-section-nav a').forEach((link) => {
        link.addEventListener('click', (event) => {
            const target = document.querySelector(link.getAttribute('href'));
            if (!target) return;
            event.preventDefault();
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    });

    renderPreview();
})();
