/**
 * SIGETH - Módulo único de Acciones de Personal y Tipos de Acción
 * Centraliza: bandeja administrativa, lista de empleados, historial,
 * catálogo de tipos de acción y comportamiento dinámico del modal.
 */
import {
    apiFetch,
    confirmAction,
    showToast,
    openAjaxModal,
    deleteRecordAjax,
    submitAjaxForm,
    initWidgets,
    initTables,
    refreshCurrentTable
} from '../sigeth.js';

const STATE = {
    page: 1,
    orderBy: '',
    direction: 'asc',
    requestSeq: 0,
    searchTimer: null
};

// ─── HELPERS DE ESTADO Y URL ─────────────────────────────────────────────────
function getWrapper() {
    return document.getElementById('table-content-wrapper');
}

function getFiltersForm() {
    return document.getElementById('filtersForm');
}

function readFiltersFromForm(form) {
    const params = new URLSearchParams();
    if (!form) return params;
    new FormData(form).forEach((value, key) => {
        const clean = String(value || '').trim();
        if (clean) params.set(key, clean);
    });
    return params;
}

function restoreStateFromUrl() {
    const url = new URL(window.location.href);
    const page = parseInt(url.searchParams.get('page') || '1', 10);
    STATE.page = Number.isNaN(page) || page < 1 ? 1 : page;
    STATE.orderBy = url.searchParams.get('order_by') || '';
    STATE.direction = url.searchParams.get('direction') === 'desc' ? 'desc' : 'asc';

    const form = getFiltersForm();
    if (form) {
        form.querySelectorAll('input, select').forEach((el) => {
            if (!el.name) return;
            const val = url.searchParams.get(el.name);
            if (val !== null) el.value = val;
        });
    }

    const quickSearch = document.getElementById('table-search') || document.getElementById('actionSearchInput');
    if (quickSearch && url.searchParams.has('q')) {
        quickSearch.value = url.searchParams.get('q') || '';
    }
}

function syncUrlWithParams(params) {
    const nextUrl = new URL(window.location.href);
    nextUrl.search = params.toString();
    window.history.replaceState({}, '', nextUrl.toString());
}

// ─── RECARGA AJAX DE TABLAS ──────────────────────────────────────────────────
async function loadPersonnelActionTable(listUrl, page = 1) {
    const wrapper = getWrapper();
    if (!wrapper || !listUrl) return;

    STATE.page = Math.max(1, parseInt(page, 10) || 1);
    const params = readFiltersFromForm(getFiltersForm());

    const quickSearch = document.getElementById('table-search') || document.getElementById('actionSearchInput');
    if (quickSearch) {
        const q = quickSearch.value.trim();
        if (q) params.set('q', q);
        else params.delete('q');
    }

    params.set('page', String(STATE.page));
    if (STATE.orderBy) {
        params.set('order_by', STATE.orderBy);
        params.set('direction', STATE.direction);
    }

    syncUrlWithParams(params);
    const currentSeq = ++STATE.requestSeq;

    try {
        const res = await apiFetch(`${listUrl}?${params.toString()}`);
        if (currentSeq !== STATE.requestSeq || !res.ok) return;

        const html = res.type === 'json' ? res.data.html : res.html;
        if (!html) return;

        wrapper.innerHTML = html;
        initWidgets(wrapper);
        initTables(wrapper);
        updateSortIndicators(wrapper);
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            showToast('No se pudo actualizar la tabla.', 'error');
        }
    }
}

function updateSortIndicators(scope) {
    if (!scope) return;
    scope.querySelectorAll('[data-order]').forEach((link) => {
        const th = link.closest('th');
        const arrow = link.querySelector('[data-role="sort-arrow"]');
        if (link.dataset.order === STATE.orderBy) {
            th?.classList.toggle('sorted-asc', STATE.direction === 'asc');
            th?.classList.toggle('sorted-desc', STATE.direction === 'desc');
            if (arrow) arrow.textContent = STATE.direction === 'asc' ? '↑' : '↓';
        } else {
            th?.classList.remove('sorted-asc', 'sorted-desc');
            if (arrow) arrow.textContent = '⇅';
        }
    });
}

// ─── ACCIONES DE NEGOCIO (REGISTRAR / ANULAR) ────────────────────────────────
async function registerPersonnelAction(url, actionNumber, listUrl) {
    if (!url) return;
    const confirmed = await confirmAction({
        title: '¿Registrar Acción de Personal?',
        text: `Vas a registrar la acción Nº ${actionNumber}. Una vez registrada, no podrá ser modificada ni eliminada.`,
        icon: 'warning',
        confirmText: 'Sí, registrar',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!confirmed) return;

    try {
        const res = await apiFetch(url, {method: 'POST'});
        const data = res.data || {};
        if (res.ok && (data.ok || data.success)) {
            showToast(data.message || 'Acción registrada correctamente.', 'success');
            if (listUrl) await loadPersonnelActionTable(listUrl, STATE.page);
            else refreshCurrentTable();
        } else {
            showToast(data.message || 'No se pudo registrar la acción.', 'warning');
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            showToast('Error de comunicación con el servidor.', 'error');
        }
    }
}

async function inactivatePersonnelAction(url, actionNumber, listUrl) {
    if (!url) return;
    const confirmed = await confirmAction({
        title: '¿Anular Acción de Personal?',
        text: `La acción Nº ${actionNumber} será marcada como inactiva. Esta operación no puede deshacerse desde esta vista.`,
        icon: 'warning',
        confirmText: 'Sí, anular',
        cancelText: 'Cancelar',
        danger: true
    });
    if (!confirmed) return;

    try {
        const res = await apiFetch(url, {method: 'POST'});
        const data = res.data || {};
        if (res.ok && (data.ok || data.success)) {
            showToast(data.message || 'Acción anulada correctamente.', 'success');
            if (listUrl) await loadPersonnelActionTable(listUrl, STATE.page);
            else refreshCurrentTable();
        } else {
            showToast(data.message || 'No se pudo anular la acción.', 'warning');
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            showToast('Error de comunicación con el servidor.', 'error');
        }
    }
}

// ─── EXPORTACIÓN CSV / IMPRESIÓN ─────────────────────────────────────────────
function exportTableToCsv(tableId) {
    const table = document.getElementById(tableId);
    if (!table) return;

    const filename = table.dataset.filename || 'acciones_personal';
    const rows = Array.from(table.querySelectorAll('tr')).map((row) =>
        Array.from(row.querySelectorAll('th, td'))
            .map((col) => `"${(col.innerText || '').replace(/\s+/g, ' ').trim().replace(/"/g, '""')}"`)
            .join(',')
    );

    const blob = new Blob([rows.join('\n')], {type: 'text/csv;charset=utf-8;'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

// ─── MODAL DE ACCIÓN DE PERSONAL (CASCADA DE UNIDADES Y PARTIDAS) ────────────
const PersonnelActionModal = {
    selectedUnitId: null,
    selectedBudgetLineId: null,

    init(modalRoot = document) {
        this.selectedUnitId = null;
        this.selectedBudgetLineId = null;
        this.initReubicarCascade(modalRoot);
        this.initBudgetLineSearch(modalRoot);
    },

    initReubicarCascade(modalRoot) {
        const wrapper = modalRoot.querySelector('#reubicar-combos-wrapper');
        if (!wrapper) return;

        const apiUrl = wrapper.dataset.unitChildrenUrl;
        if (!apiUrl) return;

        wrapper.querySelectorAll('[data-role="unit-level-group"]').forEach((el) => el.remove());
        this.loadUnitLevel(apiUrl, null, wrapper);
    },

    clearDescendantGroups(groupElement) {
        let next = groupElement?.nextElementSibling;
        while (next) {
            const toRemove = next;
            next = next.nextElementSibling;
            toRemove.remove();
        }
    },

    async loadUnitLevel(apiUrl, parentId, wrapper, insertAfterGroup = null) {
        const url = parentId ? `${apiUrl}?parent_id=${encodeURIComponent(parentId)}` : apiUrl;
        try {
            const res = await apiFetch(url);
            const data = res.data || {};
            if (!res.ok || !data.success || !Array.isArray(data.units) || data.units.length === 0) return;

            const formGroup = document.createElement('div');
            formGroup.className = 'form-group';
            formGroup.dataset.role = 'unit-level-group';

            const label = document.createElement('label');
            label.className = 'form-label';
            label.textContent = 'Seleccione Unidad:';

            const select = document.createElement('select');
            select.className = 'input-field form-control w-100';

            const defaultOption = document.createElement('option');
            defaultOption.value = '';
            defaultOption.textContent = '-- Seleccione --';
            select.appendChild(defaultOption);

            data.units.forEach((unit) => {
                const option = document.createElement('option');
                option.value = unit.id;
                option.textContent = unit.name;
                option.dataset.hasChildren = String(Boolean(unit.has_children));
                select.appendChild(option);
            });

            formGroup.appendChild(label);
            formGroup.appendChild(select);

            if (insertAfterGroup) {
                insertAfterGroup.insertAdjacentElement('afterend', formGroup);
            } else {
                wrapper.appendChild(formGroup);
            }

            select.addEventListener('change', (event) => {
                const val = event.target.value;
                const hasChildren = event.target.selectedOptions[0]?.dataset.hasChildren === 'true';
                this.selectedUnitId = val || null;
                this.syncHiddenUnitInput(wrapper.closest('form'));
                this.clearDescendantGroups(formGroup);
                if (val && hasChildren) {
                    this.loadUnitLevel(apiUrl, val, wrapper, formGroup);
                }
            });
        } catch (err) {
            if (err.message !== 'SESSION_EXPIRED') {
                showToast('Error al cargar unidades administrativas.', 'error');
            }
        }
    },

    syncHiddenUnitInput(form) {
        if (!form) return;
        let hidden = form.querySelector('input[name="movement_new_unit"]');
        if (this.selectedUnitId) {
            if (!hidden) {
                hidden = document.createElement('input');
                hidden.type = 'hidden';
                hidden.name = 'movement_new_unit';
                form.appendChild(hidden);
            }
            hidden.value = this.selectedUnitId;
        } else if (hidden) {
            hidden.value = '';
        }
    },

    initBudgetLineSearch(modalRoot) {
        const selectEl = modalRoot.querySelector('#id_new_budget_line');
        if (!selectEl || !window.$ || !window.$.fn?.select2) return;

        const ajaxUrl = selectEl.dataset.ajaxUrl;
        if (!ajaxUrl) return;

        const $select = window.$(selectEl);
        const modalContainer = selectEl.closest('#modal-root') || selectEl.closest('.modal-overlay');

        if ($select.hasClass('select2-hidden-accessible')) {
            $select.select2('destroy');
        }

        $select.select2({
            placeholder: '-- Busque por código o cargo --',
            allowClear: true,
            width: '100%',
            dropdownParent: modalContainer ? window.$(modalContainer) : window.$(document.body),
            minimumInputLength: 0,
            ajax: {
                url: ajaxUrl,
                dataType: 'json',
                delay: 250,
                data: (params) => ({term: params.term || ''}),
                processResults: (data) => ({results: data.results || []}),
                cache: true
            }
        });

        $select.off('select2:select select2:clear');
        $select.on('select2:select', (event) => {
            const data = event.params.data;
            if (!data) return;
            this.selectedBudgetLineId = data.id;
            this.displayBudgetInfo(data);
        });
        $select.on('select2:clear', () => {
            this.selectedBudgetLineId = null;
            document.getElementById('budget-info')?.classList.remove('show');
        });
    },

    displayBudgetInfo(budgetData) {
        const infoBox = document.getElementById('budget-info');
        if (!infoBox) return;

        const code = document.getElementById('budget-code');
        const position = document.getElementById('budget-position');
        const remuneration = document.getElementById('budget-remuneration');
        const program = document.getElementById('budget-program');

        if (code) code.textContent = budgetData.code || '-';
        if (position) position.textContent = budgetData.position || '-';
        if (remuneration) remuneration.textContent = `$${budgetData.remuneration || '0.00'}`;
        if (program) program.textContent = budgetData.program || '-';

        infoBox.classList.add('show');
    }
};

async function handleActionTypeChange(selectEl) {
    const baseUrl = selectEl.dataset.detailUrlTemplate;
    const typeId = selectEl.value;
    const unitSection = document.getElementById('section-unit-movement');
    const budgetSection = document.getElementById('section-budget-movement');
    const alertBox = document.getElementById('acting-action-alert');

    if (!typeId || !baseUrl) {
        alertBox?.classList.add('hidden');
        unitSection?.classList.add('hidden');
        budgetSection?.classList.add('hidden');
        return;
    }

    const url = baseUrl.replace('__ID__', encodeURIComponent(typeId));
    try {
        const res = await apiFetch(url);
        const data = res.data || {};
        if (!res.ok || !data.success) return;

        if (unitSection) {
            unitSection.classList.toggle('hidden', !data.requires_unit);
            if (!data.requires_unit) {
                PersonnelActionModal.selectedUnitId = null;
                PersonnelActionModal.syncHiddenUnitInput(selectEl.closest('form'));
            }
        }

        if (budgetSection) {
            budgetSection.classList.toggle('hidden', !data.requires_budget);
            if (!data.requires_budget && window.$) {
                window.$('#id_new_budget_line').val(null).trigger('change');
                document.getElementById('budget-info')?.classList.remove('show');
            }
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            showToast('Error al consultar la configuración del tipo de acción.', 'error');
        }
    }
}

// ─── INICIALIZACIÓN DE EVENTOS ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    const pageRoot = document.getElementById('personnel-actions-page');
    const listUrl = pageRoot?.dataset.listUrl || '';

    restoreStateFromUrl();
    initActionTypeFilterSelect();
    updateSortIndicators(getWrapper());

    // Búsqueda rápida con debounce
    const quickSearch = document.getElementById('table-search') || document.getElementById('actionSearchInput');
    if (quickSearch && listUrl) {
        quickSearch.addEventListener('input', () => {
            clearTimeout(STATE.searchTimer);
            STATE.searchTimer = setTimeout(() => loadPersonnelActionTable(listUrl, 1), 300);
        });
    }

    // Filtros administrativos
    const filtersForm = getFiltersForm();
    if (filtersForm && listUrl) {
        filtersForm.addEventListener('change', (event) => {
            if (event.target.matches('select, input[type="date"]')) {
                loadPersonnelActionTable(listUrl, 1);
            }
        });
    }

    document.getElementById('btn-filter-search')?.addEventListener('click', (event) => {
        event.preventDefault();
        loadPersonnelActionTable(listUrl, 1);
    });

    document.getElementById('btn-filter-clear')?.addEventListener('click', (event) => {
        event.preventDefault();
        filtersForm?.reset();
        STATE.orderBy = '';
        STATE.direction = 'asc';
        loadPersonnelActionTable(listUrl, 1);
    });

    document.getElementById('btn-export-excel')?.addEventListener('click', (event) => {
        event.preventDefault();
        exportTableToCsv('main-data-table');
    });

    document.getElementById('btn-export-pdf')?.addEventListener('click', (event) => {
        event.preventDefault();
        window.print();
    });

    // Delegación global de acciones del módulo
    document.addEventListener('click', (event) => {
        const trigger = event.target.closest('[data-action]');
        if (!trigger) return;

        const action = trigger.dataset.action;

        if (action === 'open-action-modal') {
            event.preventDefault();
            openAjaxModal(trigger.dataset.url, (root) => PersonnelActionModal.init(root));
            return;
        }

        if (action === 'open-detail-modal' || action === 'open-action-type-modal') {
            event.preventDefault();
            openAjaxModal(trigger.dataset.url);
            return;
        }

        if (action === 'register-action') {
            event.preventDefault();
            registerPersonnelAction(trigger.dataset.url, trigger.dataset.number || '', listUrl);
            return;
        }

        if (action === 'inactivate-action') {
            event.preventDefault();
            inactivatePersonnelAction(trigger.dataset.url, trigger.dataset.number || '', listUrl);
            return;
        }

        if (action === 'delete-action-type') {
            event.preventDefault();
            deleteRecordAjax(trigger.dataset.url, trigger.dataset.name || 'este registro', () => {
                loadPersonnelActionTable(listUrl, STATE.page);
            });
            return;
        }

        if (action === 'go-page') {
            event.preventDefault();
            if (!trigger.disabled) {
                loadPersonnelActionTable(listUrl, trigger.dataset.page);
            }
            return;
        }

        if (action === 'sort-column') {
            event.preventDefault();
            const order = trigger.dataset.order || '';
            if (STATE.orderBy === order) {
                STATE.direction = STATE.direction === 'asc' ? 'desc' : 'asc';
            } else {
                STATE.orderBy = order;
                STATE.direction = 'asc';
            }
            loadPersonnelActionTable(listUrl, 1);
            return;
        }

        if (action === 'go-back') {
            event.preventDefault();
            window.history.back();
        }
    });

    function initActionTypeFilterSelect() {
        const selectEl = document.getElementById('filter_action_type');
        if (!selectEl || !window.$ || !window.$.fn?.select2) return;

        const $select = window.$(selectEl);
        if ($select.hasClass('select2-hidden-accessible')) {
            $select.select2('destroy');
        }

        $select.select2({
            placeholder: 'Tipo de Acción',
            allowClear: true,
            width: '100%',
            dropdownParent: window.$(document.body)
        });

        // Asegurar que al seleccionar/limpiar se dispare el filtro AJAX
        $select.off('select2:select select2:clear').on('select2:select select2:clear', () => {
            selectEl.dispatchEvent(new Event('change', {bubbles: true}));
        });
    }

    // Cambio en input numérico de página
    document.addEventListener('change', (event) => {
        if (event.target.matches('[data-role="page-input"]') && listUrl) {
            const max = parseInt(event.target.dataset.maxPage || '1', 10);
            let page = parseInt(event.target.value, 10);
            if (Number.isNaN(page) || page < 1) page = 1;
            if (page > max) page = max;
            event.target.value = String(page);
            loadPersonnelActionTable(listUrl, page);
        }
    });

    // Cambio de tipo de acción dentro del modal
    document.addEventListener('change', (event) => {
        if (event.target.id === 'id_action_type') {
            handleActionTypeChange(event.target);
        }
    });

    // Envío AJAX de formularios del módulo (acción de personal y tipo de acción)
    document.addEventListener('submit', (event) => {
        if (event.target.id === 'form-create-action' || event.target.id === 'actionTypeForm') {
            submitAjaxForm(event, () => loadPersonnelActionTable(listUrl, STATE.page));
        }
    });
});

window.PersonnelActionModal = PersonnelActionModal;