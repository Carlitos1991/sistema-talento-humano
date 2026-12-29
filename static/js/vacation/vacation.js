/**
 * SIGETH - MÓDULO DE VACACIONES (CONSOLIDADO)
 * Integrado con sigeth.js (openAjaxModal, submitAjaxForm, refreshCurrentTable, Swal)
 */
document.addEventListener('DOMContentLoaded', () => {
    /* =========================================================================
       1. BUSCADOR EN TIEMPO REAL - LISTADO PRINCIPAL (vacation_request_list)
       ========================================================================= */
    const searchInput = document.getElementById('table-search');
    if (searchInput) {
        let debounceTimer;
        searchInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                const query = e.target.value.trim();
                const currentUrl = new URL(window.location.href);

                if (query) {
                    currentUrl.searchParams.set('q', query);
                } else {
                    currentUrl.searchParams.delete('q');
                }
                currentUrl.searchParams.set('page', '1');

                window.history.pushState({}, '', currentUrl.toString());

                if (typeof window.refreshCurrentTable === 'function') {
                    window.refreshCurrentTable({q: query, page: 1});
                }
            }, 350);
        });
    }

    /* =========================================================================
       2. BUSCADOR - DETALLE DE VACACIONES (employee_vacation_detail)
       ========================================================================= */
    const detailSearch = document.getElementById('vacationDetailSearch');
    if (detailSearch) {
        detailSearch.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const query = detailSearch.value.trim();
                const url = new URL(window.location.href);
                if (query) {
                    url.searchParams.set('search', query);
                } else {
                    url.searchParams.delete('search');
                }
                url.searchParams.set('page', '1');
                window.location.href = url.toString();
            }
        });
    }

    /* =========================================================================
       3. NAVEGACIÓN MANUAL POR INPUT NUMÉRICO DE PÁGINA (SERVER-SIDE)
       ========================================================================= */
    const handlePageInput = (inputEl) => {
        const wrapper = inputEl.closest('.content-table');
        const table = wrapper?.querySelector('.managed-table');
        if (!table || table.dataset.externalPagination !== 'true') return;

        let pageVal = parseInt(inputEl.value, 10);
        const maxPage = parseInt(inputEl.dataset.maxPage || inputEl.max || '1', 10);

        if (Number.isNaN(pageVal) || pageVal < 1) pageVal = 1;
        if (pageVal > maxPage) pageVal = maxPage;

        inputEl.value = String(pageVal);

        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.set('page', String(pageVal));
        window.history.pushState({}, '', currentUrl.toString());

        if (typeof window.refreshCurrentTable === 'function') {
            window.refreshCurrentTable({page: pageVal});
        }
    };

    document.addEventListener('change', (e) => {
        if (e.target.matches('.pagination-container .page-input')) {
            handlePageInput(e.target);
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.target.matches('.pagination-container .page-input') && e.key === 'Enter') {
            e.preventDefault();
            handlePageInput(e.target);
        }
    });

    /* =========================================================================
       4. RECÁLCULO EN VIVO DEL RESUMEN (MODAL PRIMER CÁLCULO)
       ========================================================================= */
    document.addEventListener('input', (e) => {
        const form = e.target.closest('#initialCalcForm');
        if (!form) return;
        if (e.target.matches('[name="carried_over_days"], [name="accrued_days"], [name="current_permit_days"]')) {
            updateInitialCalcSummary(form);
        }
    });

    /* =========================================================================
       5. GESTOR DE CLICS (LISTADO, DETALLE Y PRIMER CÁLCULO)
       ========================================================================= */
    document.addEventListener('click', (e) => {
        // A) Botones legacy con data-url (los que usan data-modal-url los gestiona sigeth.js)
        const btnLegacyModal = e.target.closest('[data-url]:not([data-modal-url])');
        if (btnLegacyModal) {
            e.preventDefault();
            const targetUrl = btnLegacyModal.dataset.url;
            if (targetUrl && typeof window.openAjaxModal === 'function') {
                window.openAjaxModal(targetUrl, () => {
                    initModalDateCalculator();
                    window.initInitialCalcModal();
                });
            }
            return;
        }

        // B) Imprimir PDF Acción de Personal (Liquidación)
        const btnPrint = e.target.closest('.js-print-action');
        if (btnPrint) {
            e.preventDefault();
            const actionId = btnPrint.dataset.actionId;
            if (actionId) {
                window.open(`/vacation/requests/liquidation-print-pdf/${actionId}/`, '_blank');
            }
            return;
        }

        // C) Aprobar, Rechazar o Anular Permisos
        const btnApprove = e.target.closest('.btn-approve-permit');
        if (btnApprove) {
            e.preventDefault();
            handlePermitAction(btnApprove.dataset.id, 'approve');
            return;
        }

        const btnReject = e.target.closest('.btn-reject-permit');
        if (btnReject) {
            e.preventDefault();
            handlePermitAction(btnReject.dataset.id, 'reject');
            return;
        }

        const btnCancel = e.target.closest('.btn-cancel-permit');
        if (btnCancel) {
            e.preventDefault();
            handlePermitAction(btnCancel.dataset.id, 'cancel');
            return;
        }

        // D) Registrar Liquidación
        const btnRegisterLiq = e.target.closest('.btn-register-liquidation');
        if (btnRegisterLiq) {
            e.preventDefault();
            handleRegisterLiquidation(btnRegisterLiq.dataset.id);
            return;
        }

        // E) Eliminar / Restaurar fila en modal de Primer Cálculo
        const btnTogglePeriod = e.target.closest('[data-toggle-period-row]');
        if (btnTogglePeriod) {
            e.preventDefault();
            const row = btnTogglePeriod.closest('[data-period-row]');
            const form = document.getElementById('initialCalcForm');
            if (!row || !form) return;

            const isExcluded = row.classList.toggle('period-row-excluded');
            const icon = btnTogglePeriod.querySelector('i');
            if (icon) {
                icon.classList.toggle('fa-trash', !isExcluded);
                icon.classList.toggle('fa-rotate-left', isExcluded);
            }

            recalculateInitialPeriods(form);
        }
    });

    /* =========================================================================
       6. ENVÍO AJAX DE FORMULARIOS DENTRO DE MODALES
       ========================================================================= */
    document.addEventListener('submit', (e) => {
        const form = e.target;
        if (form.matches('#firstVacationForm, #newVacationForm, #periodForm, #hourPermitForm, #dayPermitForm, #liquidationForm, #liquidationEditForm, #initialCalcForm, .ajax-vacation-form')) {
            if (typeof window.submitAjaxForm === 'function') {
                window.submitAjaxForm(e, (data) => {
                    if (data && data.redirect_url) {
                        window.location.href = data.redirect_url;
                        return;
                    }
                    if (typeof window.refreshCurrentTable === 'function' && document.getElementById('table-content-wrapper')) {
                        window.refreshCurrentTable();
                    } else {
                        window.location.reload();
                    }
                });
            }
        }
    });
});

/* =============================================================================
   7. FUNCIONES AUXILIARES (APROBACIONES, REGISTROS Y PRIMER CÁLCULO)
   ============================================================================= */

const toNumber = (val, fallback = 0) => {
    const parsed = parseFloat(String(val ?? fallback).replace(',', '.'));
    return Number.isNaN(parsed) ? fallback : parsed;
};

function setStrongText(cell, value) {
    if (!cell) return;
    const strong = document.createElement('strong');
    strong.textContent = value;
    cell.replaceChildren(strong);
}

window.initInitialCalcModal = function () {
    const form = document.getElementById('initialCalcForm');
    if (!form) return;
    updateInitialCalcSummary(form);
};

function updateInitialCalcSummary(form) {
    const totalEl = document.getElementById('summaryTotalDays');
    const capNoteEl = document.getElementById('summaryCapNote');
    const liquidationEl = document.getElementById('summaryLiquidationDays');
    const permitEl = document.getElementById('summaryPermitDays');
    const lostEl = document.getElementById('summaryLostDays');
    const reasonEl = document.getElementById('summaryReasonText');
    const chipsEl = document.getElementById('summaryPeriodChips');
    const alertEl = document.getElementById('summaryLossAlert');
    const alertTextEl = document.getElementById('summaryLossAlertText');
    if (!form || !totalEl || !reasonEl || !chipsEl) return;

    const fmt = (num) => num.toFixed(2).replace('.', ',');
    const isCt = form.dataset.isCt === '1';
    const annualCap = isCt ? 15 : 30;
    const maxCap = toNumber(form.dataset.maxCap, isCt ? 30 : 60);

    const carriedVal = toNumber(form.querySelector('[name="carried_over_days"]')?.value, 0);
    const accruedVal = toNumber(form.querySelector('[name="accrued_days"]')?.value, 0);
    const permitsVal = toNumber(form.querySelector('[name="current_permit_days"]')?.value, 0);

    // 1. Saldo exclusivo para permisos con cargo a vacaciones (solo ciclo actual)
    const permitBalance = Math.max(Math.min(accruedVal, annualCap) - permitsVal, 0);

    // 2. Saldo acumulado en periodos cerrados (hasta 2 periodos / tope legal)
    const cappedCarried = Math.min(carriedVal, maxCap);
    const rawTotal = cappedCarried + permitBalance;
    const finalTotal = Math.min(rawTotal, maxCap);

    // 3. Saldo disponible para liquidación sin pasar el tope legal
    const liquidationBalance = Math.max(finalTotal - permitBalance, 0);
    const lostDays = Math.max(rawTotal - maxCap, 0);

    totalEl.textContent = `${fmt(finalTotal)} días`;
    if (liquidationEl) liquidationEl.textContent = `${fmt(liquidationBalance)} d`;
    if (permitEl) permitEl.textContent = `${fmt(permitBalance)} d`;
    if (lostEl) lostEl.textContent = `${fmt(lostDays)} d`;

    if (capNoteEl) {
        capNoteEl.textContent = lostDays > 0
            ? `Tope legal: ${fmt(maxCap)} d (bruto: ${fmt(rawTotal)} d)`
            : `Tope máximo aplicable: ${fmt(maxCap)} d`;
    }

    const activeClosedRows = [];
    let currentRow = null;
    form.querySelectorAll('[data-period-row]').forEach((row) => {
        if (row.classList.contains('period-row-excluded')) return;
        const item = {
            label: row.dataset.label || 'Periodo',
            endDate: row.dataset.endDate || '',
            balance: Math.max(toNumber(row.dataset.earned, 0) - toNumber(row.dataset.permits, 0), 0),
            isCurrent: row.dataset.isCurrent === '1'
        };
        if (item.isCurrent) {
            currentRow = item;
        } else {
            activeClosedRows.push(item);
        }
    });

    // Distribuir el saldo retenido de liquidación desde el periodo cerrado más reciente hacia atrás
    let remainingLiq = liquidationBalance;
    const retainedClosed = [];
    for (let i = activeClosedRows.length - 1; i >= 0; i -= 1) {
        if (remainingLiq <= 0.001) break;
        const row = activeClosedRows[i];
        const kept = Math.min(row.balance, remainingLiq);
        const lostFromRow = Math.max(row.balance - kept, 0);
        retainedClosed.unshift({...row, kept, lostFromRow});
        remainingLiq -= kept;
    }

    const oldestRetained = retainedClosed.find((r) => r.lostFromRow > 0) || retainedClosed[0];
    const reasonParts = retainedClosed.map((r) => `${r.label}: ${fmt(r.kept)} d`);
    if (currentRow) {
        reasonParts.push(`${currentRow.label} (permisos): ${fmt(currentNet)} d`);
    }

    reasonEl.textContent =
        `Saldo de permisos (solo ciclo actual): ${fmt(permitBalance)} d. ` +
        `Saldo para liquidación (periodos cerrados, máx. 2 periodos): ${fmt(liquidationBalance)} d. ` +
        `Total proyectado: ${fmt(finalTotal)} d.`;

    const chips = retainedClosed.map((r) => {
        const badge = document.createElement('span');
        badge.className = 'badge badge-gray';
        badge.textContent = r.lostFromRow > 0
            ? `${r.label}: ${fmt(r.kept)} d (pierde ${fmt(r.lostFromRow)} d)`
            : `${r.label}: ${fmt(r.kept)} d`;
        return badge;
    });

    if (currentRow) {
        const currentBadge = document.createElement('span');
        currentBadge.className = 'badge badge-blue';
        currentBadge.textContent = `${currentRow.label} (actual): ${fmt(currentNet)} d`;
        chips.push(currentBadge);
    }
    chipsEl.replaceChildren(...chips);

    if (alertEl && alertTextEl) {
        const isCt = form.dataset.isCt === '1';
        const annualCap = isCt ? 15 : 30;
        const pendingToAccrue = Math.max(annualCap - accruedVal, 0);
        const nextLoss = finalTotal >= maxCap - 0.001 ? pendingToAccrue : Math.max(finalTotal + pendingToAccrue - maxCap, 0);

        const messages = [];
        if (lostDays > 0 && oldestRetained) {
            messages.push(`Por tope legal (${fmt(maxCap)} d) se pierden ${fmt(lostDays)} d del periodo ${oldestRetained.label}.`);
        }
        if (nextLoss > 0 && currentRow && currentRow.endDate) {
            messages.push(`Próximo a perder ${fmt(nextLoss)} d adicionales al ${currentRow.endDate} (fin del ciclo actual) si no hace uso de sus vacaciones.`);
        }

        if (messages.length > 0) {
            alertTextEl.textContent = messages.join(' ');
            alertEl.classList.remove('hidden');
        } else {
            alertEl.classList.add('hidden');
        }
    }
}

function recalculateInitialPeriods(form) {
    const maxCap = toNumber(form.dataset.maxCap, 60);
    const rows = form.querySelectorAll('[data-period-row]');
    const excludedIds = [];

    let runningCarried = 0;
    let currentAccrued = 0;
    let currentPermits = 0;

    rows.forEach((row) => {
        const excluded = row.classList.contains('period-row-excluded');
        const runningCell = row.querySelector('[data-cell-running]');
        const isCurrent = row.dataset.isCurrent === '1';

        if (excluded) {
            excludedIds.push(row.dataset.rowId);
            setStrongText(runningCell, '0.00');
            return;
        }

        const earned = toNumber(row.dataset.earned, 0);
        const permits = toNumber(row.dataset.permits, 0);
        const balance = Math.max(earned - permits, 0);

        if (isCurrent) {
            currentAccrued = earned;
            currentPermits = permits;
            const totalWithCurrent = Math.min(runningCarried + balance, maxCap);
            setStrongText(runningCell, totalWithCurrent.toFixed(2));
        } else {
            runningCarried = Math.min(runningCarried + balance, maxCap);
            setStrongText(runningCell, runningCarried.toFixed(2));
        }
    });

    const excludedInput = document.getElementById('excludedPeriodsInput');
    if (excludedInput) excludedInput.value = excludedIds.join(',');

    const carriedField = form.querySelector('[name="carried_over_days"]');
    const accruedField = form.querySelector('[name="accrued_days"]');
    const permitsField = form.querySelector('[name="current_permit_days"]');

    if (carriedField) carriedField.value = runningCarried.toFixed(2);
    if (accruedField) accruedField.value = currentAccrued.toFixed(2);
    if (permitsField) permitsField.value = currentPermits.toFixed(2);

    updateInitialCalcSummary(form);
}

function handlePermitAction(permitId, action) {
    if (!permitId) return;

    const configs = {
        approve: {
            title: '¿Aprobar permiso?',
            text: 'Se descontará del balance de vacaciones del empleado.',
            icon: 'question',
            confirmText: 'Sí, aprobar',
            url: `/vacation/requests/approve-permit/${permitId}/`
        },
        reject: {
            title: '¿Rechazar permiso?',
            text: 'El permiso pasará a estado Rechazado.',
            icon: 'warning',
            confirmText: 'Sí, rechazar',
            url: `/vacation/requests/reject-permit/${permitId}/`
        },
        cancel: {
            title: '¿Anular permiso?',
            text: 'Si ya estaba aprobado, se revertirá el descuento en el saldo.',
            icon: 'warning',
            confirmText: 'Sí, anular',
            url: `/vacation/requests/cancel-permit/${permitId}/`
        }
    };

    const cfg = configs[action];
    if (!cfg) return;

    Swal.fire({
        title: cfg.title,
        text: cfg.text,
        icon: cfg.icon,
        showCancelButton: true,
        confirmButtonText: cfg.confirmText,
        cancelButtonText: 'Cancelar'
    }).then((result) => {
        if (result.isConfirmed) {
            const csrfToken = document.querySelector('[name=csrfmiddlewaretoken]')?.value || '';

            fetch(cfg.url, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRFToken': csrfToken
                }
            })
                .then((res) => res.json())
                .then((data) => {
                    if (data.success) {
                        if (typeof window.showToast === 'function') {
                            window.showToast(data.message || 'Operación completada', 'success');
                        }
                        setTimeout(() => window.location.reload(), 600);
                    } else {
                        Swal.fire({
                            icon: 'error',
                            title: 'Atención',
                            text: data.message || 'No se pudo procesar la solicitud.'
                        });
                    }
                })
                .catch((err) => {
                    console.error(err);
                    Swal.fire({icon: 'error', title: 'Error', text: 'Error de comunicación con el servidor.'});
                });
        }
    });
}

function handleRegisterLiquidation(actionId) {
    if (!actionId) return;

    Swal.fire({
        title: '¿Registrar liquidación?',
        text: 'Esta acción creará el historial de vacaciones y descontará los días del balance.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Sí, registrar',
        cancelButtonText: 'Cancelar'
    }).then((result) => {
        if (result.isConfirmed) {
            const csrfToken = document.querySelector('[name=csrfmiddlewaretoken]')?.value || '';

            fetch(`/vacation/requests/register-liquidation/${actionId}/`, {
                method: 'POST',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-CSRFToken': csrfToken
                }
            })
                .then((res) => res.json())
                .then((data) => {
                    if (data.success) {
                        if (typeof window.showToast === 'function') {
                            window.showToast(data.message || 'Liquidación registrada con éxito', 'success');
                        }
                        setTimeout(() => window.location.reload(), 600);
                    } else {
                        Swal.fire({
                            icon: 'error',
                            title: 'Atención',
                            text: data.message || 'No se pudo registrar la liquidación.'
                        });
                    }
                })
                .catch((err) => {
                    console.error(err);
                    Swal.fire({icon: 'error', title: 'Error', text: 'Error de comunicación con el servidor.'});
                });
        }
    });
}

function initModalDateCalculator() {
    const startInput = document.getElementById('id_start_date');
    const endInput = document.getElementById('id_end_date');
    const daysCounter = document.getElementById('daysCounter') || document.getElementById('daysCounterEdit');
    const calculatedDaysSpan = document.getElementById('calculatedDays') || document.getElementById('calculatedDaysEdit');

    if (!startInput || !endInput || !daysCounter || !calculatedDaysSpan) return;

    const calculate = () => {
        if (startInput.value && endInput.value) {
            const start = new Date(startInput.value);
            const end = new Date(endInput.value);
            if (end >= start) {
                const diffTime = Math.abs(end - start);
                calculatedDaysSpan.textContent = String(Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1);
                daysCounter.classList.remove('hidden');
            } else {
                daysCounter.classList.add('hidden');
            }
        } else {
            daysCounter.classList.add('hidden');
        }
    };

    startInput.addEventListener('change', calculate);
    endInput.addEventListener('change', calculate);
}

/* =============================================================================
   8. BANDEJA DE NOVEDADES Y SOLICITUDES DE PERSONAL (schedule_discrepancies_list)
   ============================================================================= */
document.addEventListener('DOMContentLoaded', () => {
    const discrepanciesContainer = document.getElementById('discrepanciesPageContainer');
    if (!discrepanciesContainer) return;

    const listUrl = discrepanciesContainer.dataset.listUrl;
    const currentStatus = discrepanciesContainer.dataset.currentStatus || '';
    const searchDiscrepanciesInput = document.getElementById('searchDiscrepanciesInput');
    const tableWrapper = document.getElementById('discrepanciesTableWrapper');
    const modalReassign = document.getElementById('modalReassignDiscrepancy');
    const formReassign = document.getElementById('formReassignDiscrepancy');

    let discrepancySearchTimer = null;

    const getCookieCsrf = () => {
        const input = document.querySelector('[name=csrfmiddlewaretoken]');
        if (input) return input.value;
        const match = document.cookie.match(/csrftoken=([^;]+)/);
        return match ? match[1] : '';
    };

    const closeReassignModal = () => {
        if (modalReassign) modalReassign.classList.add('hidden');
    };

    const fetchFilteredDiscrepancies = (query, page = 1) => {
        const url = new URL(listUrl, window.location.origin);
        if (currentStatus) url.searchParams.set('status', currentStatus);
        if (query) url.searchParams.set('q', query);
        if (page > 1) url.searchParams.set('page', String(page));

        window.history.pushState({}, '', url.toString());

        fetch(url.toString(), {
            headers: {'X-Requested-With': 'XMLHttpRequest'}
        })
            .then((res) => res.json())
            .then((data) => {
                if (data.success && tableWrapper) {
                    tableWrapper.innerHTML = data.html;
                    const newTable = tableWrapper.querySelector('.managed-table');
                    if (newTable && typeof TableManager !== 'undefined') {
                        new TableManager(newTable);
                    }
                }
            })
            .catch(() => {
                Swal.fire('Error', 'No se pudo actualizar la búsqueda.', 'error');
            });
    };

    if (searchDiscrepanciesInput) {
        searchDiscrepanciesInput.addEventListener('input', (e) => {
            clearTimeout(discrepancySearchTimer);
            const query = e.target.value.trim();
            discrepancySearchTimer = setTimeout(() => {
                fetchFilteredDiscrepancies(query, 1);
            }, 300);
        });
    }

    if (tableWrapper) {
        tableWrapper.addEventListener('click', (e) => {
            const btn = e.target.closest('.page-btn');
            if (!btn || btn.disabled) return;
            e.preventDefault();
            e.stopPropagation();

            const targetPage = parseInt(btn.dataset.page, 10) || 1;
            const query = searchDiscrepanciesInput ? searchDiscrepanciesInput.value.trim() : '';
            fetchFilteredDiscrepancies(query, targetPage);
        }, true);

        const handleDiscrepancyPageInput = (inputEl) => {
            let pageVal = parseInt(inputEl.value, 10);
            const maxPage = parseInt(inputEl.dataset.maxPage || inputEl.max || '1', 10);
            if (Number.isNaN(pageVal) || pageVal < 1) pageVal = 1;
            if (pageVal > maxPage) pageVal = maxPage;
            inputEl.value = String(pageVal);

            const query = searchDiscrepanciesInput ? searchDiscrepanciesInput.value.trim() : '';
            fetchFilteredDiscrepancies(query, pageVal);
        };

        tableWrapper.addEventListener('change', (e) => {
            if (e.target.matches('.page-input')) {
                handleDiscrepancyPageInput(e.target);
            }
        });

        tableWrapper.addEventListener('keydown', (e) => {
            if (e.target.matches('.page-input') && e.key === 'Enter') {
                e.preventDefault();
                handleDiscrepancyPageInput(e.target);
            }
        });
    }

    const loadUnitLevel = (parentId, wrapper) => {
        const formGroup = document.createElement('div');
        formGroup.className = 'form-group mb-2';

        const label = document.createElement('label');
        label.className = 'form-label';
        label.textContent = parentId ? 'Seleccione la unidad dependiente' : 'Unidad administrativa de destino *';

        const select = document.createElement('select');
        select.className = 'input-field';
        select.disabled = true;

        const loadingOpt = document.createElement('option');
        loadingOpt.value = '';
        loadingOpt.textContent = 'Cargando unidades...';
        select.appendChild(loadingOpt);

        formGroup.append(label, select);
        wrapper.appendChild(formGroup);

        const url = parentId
            ? `/vacation/units/sub-units/${encodeURIComponent(parentId)}/`
            : '/vacation/units/sub-units/';

        fetch(url, {headers: {'X-Requested-With': 'XMLHttpRequest'}})
            .then((res) => {
                if (!res.ok) throw new Error('Error al cargar unidades.');
                return res.json();
            })
            .then((data) => {
                const units = data.units || [];
                if (!units.length) {
                    formGroup.remove();
                    return;
                }
                const defaultOpt = document.createElement('option');
                defaultOpt.value = '';
                defaultOpt.textContent = '-- Seleccione --';
                const options = [defaultOpt, ...units.map((unit) => {
                    const opt = document.createElement('option');
                    opt.value = unit.id;
                    opt.textContent = unit.name;
                    return opt;
                })];
                select.replaceChildren(...options);
                select.disabled = false;
            })
            .catch(() => {
                const errOpt = document.createElement('option');
                errOpt.value = '';
                errOpt.textContent = 'Error al cargar unidades';
                select.replaceChildren(errOpt);
            });

        select.addEventListener('change', () => {
            let nextGroup = formGroup.nextElementSibling;
            while (nextGroup) {
                const toRemove = nextGroup;
                nextGroup = nextGroup.nextElementSibling;
                toRemove.remove();
            }
            if (select.value) {
                loadUnitLevel(select.value, wrapper);
            }
        });
    };

    const openReassignModal = (reqId, empName, reqType, unitName) => {
        document.getElementById('reassignReqId').value = reqId;
        document.getElementById('reassignEmpName').textContent = empName;
        document.getElementById('reassignAdminNote').value = '';

        const helpTextEl = document.getElementById('reassignHelpText');
        helpTextEl.textContent = reqType === 'MISSING_EMPLOYEE'
            ? `Solicitud de ingreso a: ${unitName}`
            : `Reportado que NO pertenece a: ${unitName}. Seleccione la dependencia de destino real.`;

        const wrapper = document.getElementById('reassign-unit-combos-wrapper');
        wrapper.replaceChildren();
        loadUnitLevel(null, wrapper);

        if (modalReassign) modalReassign.classList.remove('hidden');
    };

    const rejectDiscrepancyRequest = (reqId, empName) => {
        Swal.fire({
            title: `¿Desestimar novedad de ${empName}?`,
            text: 'La solicitud será archivada y el servidor volverá a estar habilitado en su dependencia.',
            input: 'textarea',
            inputPlaceholder: 'Motivo de rechazo para la dependencia...',
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'Sí, Desestimar',
            cancelButtonText: 'Cancelar',
            customClass: {
                confirmButton: 'swal2-confirm btn-swal-danger',
                cancelButton: 'swal2-cancel btn-swal-cancel'
            }
        }).then((result) => {
            if (!result.isConfirmed) return;

            Swal.showLoading();
            const formData = new FormData();
            formData.append('action', 'reject');
            formData.append('admin_note', result.value || '');

            fetch(`/vacation/schedule/discrepancies/${reqId}/resolve/`, {
                method: 'POST',
                headers: {
                    'X-CSRFToken': getCookieCsrf(),
                    'X-Requested-With': 'XMLHttpRequest'
                },
                body: formData
            })
                .then((res) => res.json())
                .then((data) => {
                    if (data.success) {
                        Swal.fire({
                            icon: 'success',
                            title: 'Desestimada',
                            text: data.message,
                            timer: 1500,
                            showConfirmButton: false
                        }).then(() => window.location.reload());
                    } else {
                        Swal.fire('Error', data.message || 'No se pudo procesar.', 'error');
                    }
                })
                .catch(() => Swal.fire('Error', 'Error al comunicar con el servidor.', 'error'));
        });
    };

    discrepanciesContainer.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (!actionBtn) return;

        const action = actionBtn.dataset.action;
        if (action === 'open-reassign') {
            openReassignModal(
                actionBtn.dataset.reqId,
                actionBtn.dataset.empName,
                actionBtn.dataset.reqType,
                actionBtn.dataset.unitName
            );
        } else if (action === 'reject-request') {
            rejectDiscrepancyRequest(actionBtn.dataset.reqId, actionBtn.dataset.empName);
        } else if (action === 'close-reassign-modal') {
            closeReassignModal();
        }
    });

    if (formReassign) {
        formReassign.addEventListener('submit', (e) => {
            e.preventDefault();
            const reqId = document.getElementById('reassignReqId').value;
            const adminNote = document.getElementById('reassignAdminNote').value.trim();
            const selectedUnits = Array.from(document.querySelectorAll('#reassign-unit-combos-wrapper select'))
                .map((sel) => sel.value)
                .filter(Boolean);
            const targetUnitId = selectedUnits[selectedUnits.length - 1];

            if (!targetUnitId) {
                Swal.fire('Atención', 'Debe seleccionar al menos una Dirección o Unidad de destino.', 'warning');
                return;
            }

            Swal.fire({
                title: '¿Confirmar Reubicación?',
                text: 'El funcionario será reasignado al área elegida y la novedad quedará Resuelta.',
                icon: 'question',
                showCancelButton: true,
                confirmButtonText: 'Sí, Reubicar',
                cancelButtonText: 'Cancelar'
            }).then((result) => {
                if (!result.isConfirmed) return;

                Swal.showLoading();
                const formData = new FormData();
                formData.append('action', 'resolve');
                formData.append('target_unit_id', targetUnitId);
                formData.append('admin_note', adminNote);

                fetch(`/vacation/schedule/discrepancies/${reqId}/resolve/`, {
                    method: 'POST',
                    headers: {
                        'X-CSRFToken': getCookieCsrf(),
                        'X-Requested-With': 'XMLHttpRequest'
                    },
                    body: formData
                })
                    .then((res) => res.json())
                    .then((data) => {
                        if (data.success) {
                            closeReassignModal();
                            Swal.fire({
                                icon: 'success',
                                title: 'Reubicación Exitosa',
                                text: data.message,
                                timer: 1500,
                                showConfirmButton: false
                            }).then(() => window.location.reload());
                        } else {
                            Swal.fire('Error', data.message || 'No se pudo procesar.', 'error');
                        }
                    })
                    .catch(() => Swal.fire('Error', 'Error de conexión con el servidor.', 'error'));
            });
        });
    }
});