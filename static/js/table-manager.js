/**
 * SIGETH - Gestor Universal de Tablas (Ordenamiento, Filtrado y Paginación)
 */
import { apiFetch } from '../sigeth.js';

export class TableManager {
    constructor(tableElement) {
        this.table = tableElement;
        this.tbody = this.table.querySelector('tbody');
        if (!this.tbody) return;

        this.originalRows = Array.from(this.tbody.querySelectorAll('tr'));
        this.currentRows = [...this.originalRows];

        this.pageSize = parseInt(this.table.dataset.pageSize, 10) || 10;
        this.currentPage = 1;
        this.sortCol = null;
        this.sortAsc = true;

        if (window._currentTableSort) {
            this.sortCol = window._currentTableSort.col;
            this.sortAsc = window._currentTableSort.asc;
        }

        this.externalPagination = this.table.dataset.externalPagination === 'true';
        this.externalSearch = this.table.dataset.externalSearch === 'true';

        this.filterState = {
            search: '',
            column: null,
            value: 'all'
        };

        this.wrapper = this.table.closest('.content-table') || this.table.parentElement;
        this.searchInput = this.wrapper?.querySelector('.table-search-input') || document.getElementById('table-search');

        this.initSortHeaders();

        if (!this.externalSearch) {
            this.initSearch();
        }

        if (!this.externalPagination) {
            this.initPagination();
            this.render();
        }

        this.table._tableManager = this;
    }

    initSearch() {
        if (!this.searchInput) return;

        if (this.searchInput._tmSearchHandler) {
            this.searchInput.removeEventListener('input', this.searchInput._tmSearchHandler);
        }
        const handler = (e) => {
            this.filterState.search = e.target.value.toLowerCase().trim();
            this.applyGlobalFilters();
        };
        this.searchInput._tmSearchHandler = handler;
        this.searchInput.addEventListener('input', handler);
    }

    applyGlobalFilters() {
        let result = [...this.originalRows];

        if (this.filterState.value !== 'all' && this.filterState.column) {
            result = result.filter(row =>
                row.getAttribute(`data-${this.filterState.column}`) === this.filterState.value
            );
        }

        if (this.filterState.search) {
            result = result.filter(row =>
                row.innerText.toLowerCase().includes(this.filterState.search)
            );
        }

        this.currentRows = result;
        this.currentPage = 1;

        if (this.sortCol !== null) this.sortData();
        this.render();
    }

    filterByColumnData(columnName, value) {
        this.filterState.column = columnName;
        this.filterState.value = value;
        this.applyGlobalFilters();
    }

    initSortHeaders() {
        const headers = this.table.querySelectorAll('thead th');
        headers.forEach((th, index) => {
            if (th.classList.contains('no-sort')) return;
            th.classList.add('sortable-header');

            if (!th.querySelector('.sort-arrow')) {
                const spacer = document.createTextNode(' ');
                const span = document.createElement('span');
                span.className = 'sort-arrow';
                span.textContent = '⇅';
                th.appendChild(spacer);
                th.appendChild(span);
            }

            if (!th.dataset.tmInit) {
                th.addEventListener('click', () => {
                    if (th._tm_handling) return;
                    this.handleSort(index, th, headers);
                });
                th.dataset.tmInit = '1';
            }
        });
    }

    async handleSort(colIndex, clickedTh, allHeaders) {
        if (this.sortCol === colIndex) {
            this.sortAsc = !this.sortAsc;
        } else {
            this.sortCol = colIndex;
            this.sortAsc = true;
            allHeaders.forEach(h => {
                h.classList.remove('sorted-asc', 'sorted-desc');
                const arrow = h.querySelector('.sort-arrow');
                if (arrow) arrow.innerText = '⇅';
            });
        }

        clickedTh.classList.remove('sorted-asc', 'sorted-desc');
        clickedTh.classList.add(this.sortAsc ? 'sorted-asc' : 'sorted-desc');
        const arrow = clickedTh.querySelector('.sort-arrow');
        if (arrow) arrow.innerText = this.sortAsc ? '↑' : '↓';

        if (this.externalPagination || this.externalSearch) {
            const field = allHeaders[colIndex]?.dataset?.field || null;
            if (!field) return;

            window._currentTableSort = { col: colIndex, asc: this.sortAsc };

            const oldTableContainer = this.table.closest('.table-container');
            if (oldTableContainer) {
                oldTableContainer.style.opacity = '0.4';
                oldTableContainer.style.pointerEvents = 'none';
            }

            const listUrl = this.table.getAttribute('data-list-url') || window.location.pathname;
            const params = new URLSearchParams(window.location.search);
            params.set('page', 1);
            params.set('sort_field', field);
            params.set('sort_dir', this.sortAsc ? 'asc' : 'desc');

            try {
                const res = await apiFetch(`${listUrl}?${params.toString()}`);
                const html = res.type === 'json' ? (res.data.html || '') : res.html;
                if (!html) return;

                const temp = document.createElement('div');
                temp.innerHTML = html;

                const newTableContainer = temp.querySelector('.table-container');
                const newPagination = temp.querySelector('.pagination-container');
                const oldPagination = document.getElementById('js-pagination') || oldTableContainer?.nextElementSibling;

                if (newTableContainer && oldTableContainer) {
                    oldTableContainer.replaceWith(newTableContainer);
                }
                if (newPagination && oldPagination?.classList?.contains('pagination-container')) {
                    oldPagination.replaceWith(newPagination);
                } else if (newPagination && newTableContainer) {
                    newTableContainer.after(newPagination);
                }

                const newTable = newTableContainer?.querySelector('.managed-table');
                if (newTable) {
                    new TableManager(newTable);
                    const s = window._currentTableSort;
                    const ths = newTable.querySelectorAll('thead th');
                    if (ths[s.col]) {
                        ths[s.col].classList.add(s.asc ? 'sorted-asc' : 'sorted-desc');
                        const a = ths[s.col].querySelector('.sort-arrow');
                        if (a) a.innerText = s.asc ? '↑' : '↓';
                    }
                }
            } catch (err) {
                if (err.message !== 'SESSION_EXPIRED') {
                    console.error('Error al ordenar la tabla:', err);
                }
                if (oldTableContainer) {
                    oldTableContainer.style.opacity = '1';
                    oldTableContainer.style.pointerEvents = 'auto';
                }
            }
            return;
        }

        this.sortData();
        this.render();
    }

    compareValues(a, b) {
        const isVersionStr = (s) => /^\d+(\.\d+)*$/.test(s.trim());
        if (isVersionStr(a) && isVersionStr(b)) {
            const partsA = a.trim().split('.').map(Number);
            const partsB = b.trim().split('.').map(Number);
            const len = Math.max(partsA.length, partsB.length);
            for (let i = 0; i < len; i++) {
                const na = partsA[i] ?? 0;
                const nb = partsB[i] ?? 0;
                if (na !== nb) return na - nb;
            }
            return 0;
        }

        const numA = parseFloat(a.replace(/[^0-9.-]+/g, ''));
        const numB = parseFloat(b.replace(/[^0-9.-]+/g, ''));
        if (!isNaN(numA) && !isNaN(numB) && a !== '' && b !== '') {
            return numA - numB;
        }

        return a.localeCompare(b, undefined, { sensitivity: 'base' });
    }

    sortData() {
        if (this.sortCol === null) return;
        this.currentRows.sort((rowA, rowB) => {
            const cellElA = rowA.children[this.sortCol];
            const cellElB = rowB.children[this.sortCol];
            const cellA = cellElA?.dataset?.sort ? String(cellElA.dataset.sort).trim() : (cellElA?.innerText.trim() || '');
            const cellB = cellElB?.dataset?.sort ? String(cellElB.dataset.sort).trim() : (cellElB?.innerText.trim() || '');
            const cmp = this.compareValues(cellA, cellB);
            return this.sortAsc ? cmp : -cmp;
        });
    }

    updateStats() {
        const elTotal = document.getElementById('stat-total');
        const elActive = document.getElementById('stat-active');
        const elInactive = document.getElementById('stat-inactive');

        if (elTotal) elTotal.innerText = this.originalRows.length;
        if (elActive || elInactive) {
            const active = this.originalRows.filter(r => r.dataset.status === 'true').length;
            const inactive = this.originalRows.filter(r => r.dataset.status === 'false').length;
            if (elActive) elActive.innerText = active;
            if (elInactive) elInactive.innerText = inactive;
        }
    }

    initPagination() {
        const contentTable = this.table.closest('.content-table');
        let pagContainer = contentTable?.querySelector(':scope > .pagination-container')
            || (contentTable?.nextElementSibling?.classList.contains('pagination-container') ? contentTable.nextElementSibling : null);

        if (!pagContainer) {
            pagContainer = document.createElement('div');
            pagContainer.className = 'pagination-container';
            if (contentTable) {
                contentTable.appendChild(pagContainer);
            } else {
                this.table.parentNode.insertBefore(pagContainer, this.table.nextSibling);
            }
        }
        this.pagContainer = pagContainer;
    }

    renderPaginationControls(totalPages) {
        const totalRows = this.currentRows.length;
        const start = totalRows === 0 ? 0 : (this.currentPage - 1) * this.pageSize + 1;
        const end = Math.min(this.currentPage * this.pageSize, totalRows);

        if (!this.pagContainer) return;
        this.pagContainer.style.display = 'flex';

        const prevDisabled = this.currentPage === 1;
        const nextDisabled = this.currentPage === totalPages || totalRows === 0;
        const showControls = totalPages > 1 && totalRows > 0;

        this.pagContainer.innerHTML = `
            <div class="pagination-info">
                Mostrando ${start} a ${end} de ${totalRows}
            </div>
            <div class="pagination-controls" style="${!showControls ? 'visibility:hidden;' : ''}">
                <button type="button" class="page-btn page-first" title="Primera" ${prevDisabled ? 'disabled' : ''}>
                    <i class="fas fa-angle-double-left"></i>
                </button>
                <button type="button" class="page-btn page-prev" title="Anterior" ${prevDisabled ? 'disabled' : ''}>
                    <i class="fas fa-angle-left"></i>
                </button>
                <div class="page-input-wrapper">
                    <input type="number" class="page-input" value="${this.currentPage}" min="1" max="${totalPages}">
                    <span class="total-pages-badge">de ${totalPages}</span>
                </div>
                <button type="button" class="page-btn page-next" title="Siguiente" ${nextDisabled ? 'disabled' : ''}>
                    <i class="fas fa-angle-right"></i>
                </button>
                <button type="button" class="page-btn page-last" title="Última" ${nextDisabled ? 'disabled' : ''}>
                    <i class="fas fa-angle-double-right"></i>
                </button>
            </div>
        `;

        if (!showControls) return;

        const input = this.pagContainer.querySelector('.page-input');
        const go = (page) => {
            if (page < 1) page = 1;
            if (page > totalPages) page = totalPages;
            this.currentPage = page;
            this.render();
        };

        this.pagContainer.querySelector('.page-first').onclick = () => go(1);
        this.pagContainer.querySelector('.page-prev').onclick = () => go(this.currentPage - 1);
        this.pagContainer.querySelector('.page-next').onclick = () => go(this.currentPage + 1);
        this.pagContainer.querySelector('.page-last').onclick = () => go(totalPages);

        input.addEventListener('change', () => go(parseInt(input.value, 10) || 1));
        input.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') go(parseInt(input.value, 10) || 1);
        });
    }

    render() {
        this.updateStats();

        const totalRows = this.currentRows.length;
        const totalPages = Math.max(Math.ceil(totalRows / this.pageSize), 1);

        if (this.currentPage > totalPages) this.currentPage = totalPages;
        if (this.currentPage < 1) this.currentPage = 1;

        const start = (this.currentPage - 1) * this.pageSize;
        const end = start + this.pageSize;

        this.tbody.innerHTML = '';

        if (totalRows > 0) {
            this.currentRows.slice(start, end).forEach(row => {
                row.style.display = '';
                this.tbody.appendChild(row);
            });
        } else {
            const headerThs = Array.from(this.table.querySelectorAll('thead th'));
            const msgRow = document.createElement('tr');
            msgRow.className = 'empty-results-row';
            const msgTd = document.createElement('td');
            msgTd.colSpan = Math.max(headerThs.length, 1);
            msgTd.style.textAlign = 'center';
            msgTd.innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;padding:40px 0;color:#94a3b8;">
                    <i class="fas fa-search" style="font-size:1.6em;margin-bottom:10px;"></i>
                    <span>Sin resultados</span>
                </div>`;
            msgRow.appendChild(msgTd);
            this.tbody.appendChild(msgRow);
        }

        this.renderPaginationControls(totalPages);
    }
}

export async function refreshCurrentTable(extraParams = {}, callback = null) {
    const wrapper = document.getElementById('table-content-wrapper')
        || document.querySelector('.table-container')?.parentElement;

    if (!wrapper) {
        window.location.reload();
        return;
    }

    const searchInput = wrapper.parentElement?.querySelector('.table-search-input')
        || document.getElementById('table-search')
        || document.querySelector('input[type="text"][name="q"]');

    const activeQuery = searchInput ? searchInput.value.trim() : '';
    const inactiveSwitch = document.querySelector('input[name="show_inactive"], #show_inactive, input[id*="Inactive"]');

    const requestUrl = new URL(window.location.href);
    if (activeQuery) requestUrl.searchParams.set('q', activeQuery);
    if (inactiveSwitch) requestUrl.searchParams.set('show_inactive', inactiveSwitch.checked);

    Object.entries(extraParams).forEach(([key, val]) => {
        if (val !== null && val !== undefined && val !== '') {
            requestUrl.searchParams.set(key, val);
        } else {
            requestUrl.searchParams.delete(key);
        }
    });

    wrapper.style.opacity = '0.5';

    try {
        const res = await apiFetch(requestUrl.toString());
        const html = res.type === 'json' ? (res.data.html || '') : res.html;
        const fullData = res.type === 'json' ? res.data : null;

        if (!html) return;
        wrapper.innerHTML = html;

        const table = wrapper.querySelector('.managed-table');
        if (table) {
            const mgr = new TableManager(table);
            if (table.dataset.externalSearch !== 'true' && activeQuery) {
                mgr.filterState.search = activeQuery.toLowerCase();
                mgr.applyGlobalFilters();
            }
            document.dispatchEvent(new CustomEvent('sigeth:table:updated', { detail: { table, manager: mgr, data: fullData } }));
        }

        if (typeof callback === 'function') callback(fullData);
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            console.error('Error al refrescar la tabla parcial:', err);
        }
    } finally {
        wrapper.style.opacity = '1';
    }
}

export function initTables(container = document) {
    container.querySelectorAll('.managed-table').forEach(t => {
        if (!t._tableManager) new TableManager(t);
    });
}

function getExternalPaginationHandler() {
    const pageHandlers = [
        ['documentFiltersForm', window.applyDocumentFilters],
        ['personFiltersForm', window.applyPersonFilters],
        ['budget-filter-form', window.applyBudgetFilters],
        ['filtersForm', window.applyPermitFilters],
    ];
    return pageHandlers.find(([formId, handler]) =>
        document.getElementById(formId) && typeof handler === 'function'
    )?.[1] || null;
}

// Delegación global de ordenamiento client-side
document.addEventListener('click', (e) => {
    const th = e.target.closest('.managed-table thead th');
    if (!th || th.classList.contains('no-sort')) return;
    const table = th.closest('.managed-table');
    if (!table || table.dataset.externalPagination === 'true' || table.dataset.externalSearch === 'true') return;

    const headers = Array.from(table.querySelectorAll('thead th'));
    const colIndex = headers.indexOf(th);
    if (colIndex === -1) return;

    let mgr = table._tableManager || new TableManager(table);
    try {
        th._tm_handling = true;
        mgr.handleSort(colIndex, th, headers);
    } finally {
        setTimeout(() => { delete th._tm_handling; }, 60);
    }
}, true);

// Delegación global de paginación AJAX server-side
document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.page-btn');
    if (!btn || btn.closest('#latest-notifications-wrapper')) return;

    const table = document.querySelector('.managed-table');
    if (!table || table.dataset.externalPagination !== 'true') return;
    if (btn.hasAttribute('disabled') || btn.classList.contains('disabled')) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    const pageNumber = parseInt(btn.dataset.page, 10) || 1;
    const pageHandler = getExternalPaginationHandler();
    if (pageHandler) {
        pageHandler(pageNumber);
        return;
    }

    const oldTableContainer = table.closest('.table-container');
    const oldPagination = btn.closest('.pagination-container');
    if (oldTableContainer) {
        oldTableContainer.style.opacity = '0.4';
        oldTableContainer.style.pointerEvents = 'none';
    }

    const listUrl = table.getAttribute('data-list-url') || window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    params.set('page', pageNumber);

    if (window._currentTableSort) {
        const th = table.querySelectorAll('thead th')[window._currentTableSort.col];
        if (th?.dataset?.field) {
            params.set('sort_field', th.dataset.field);
            params.set('sort_dir', window._currentTableSort.asc ? 'asc' : 'desc');
        }
    }

    try {
        const res = await apiFetch(`${listUrl}?${params.toString()}`);
        const html = res.type === 'json' ? (res.data.html || '') : res.html;
        if (!html) return;

        const temp = document.createElement('div');
        temp.innerHTML = html;

        const newTableContainer = temp.querySelector('.table-container');
        const newPagination = temp.querySelector('.pagination-container');

        if (newTableContainer && oldTableContainer) oldTableContainer.replaceWith(newTableContainer);
        if (newPagination && oldPagination) oldPagination.replaceWith(newPagination);

        const newTable = document.querySelector('.managed-table');
        if (newTable) {
            new TableManager(newTable);
            if (window._currentTableSort) {
                const s = window._currentTableSort;
                const newThs = newTable.querySelectorAll('thead th');
                if (newThs[s.col]) {
                    newThs[s.col].classList.add(s.asc ? 'sorted-asc' : 'sorted-desc');
                    const arrow = newThs[s.col].querySelector('.sort-arrow');
                    if (arrow) arrow.innerText = s.asc ? '↑' : '↓';
                }
            }
        }
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') console.error('Error al cambiar de página AJAX:', err);
        if (oldTableContainer) {
            oldTableContainer.style.opacity = '1';
            oldTableContainer.style.pointerEvents = 'auto';
        }
    }
}, true);

document.addEventListener('change', (e) => {
    const input = e.target.closest('.pagination-container .page-input');
    const handler = input && getExternalPaginationHandler();
    if (!handler) return;
    e.preventDefault();
    const page = Math.max(1, parseInt(input.value, 10) || 1);
    const maxPage = parseInt(input.max, 10);
    handler(maxPage ? Math.min(page, maxPage) : page);
});

document.addEventListener('keydown', (e) => {
    const input = e.target.closest('.pagination-container .page-input');
    if (!input || e.key !== 'Enter') return;
    const handler = getExternalPaginationHandler();
    if (!handler) return;
    e.preventDefault();
    const page = Math.max(1, parseInt(input.value, 10) || 1);
    const maxPage = parseInt(input.max, 10);
    handler(maxPage ? Math.min(page, maxPage) : page);
});