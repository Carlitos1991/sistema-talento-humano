/**
 * SIGETH - Gestor Universal de Tablas
 */
import {apiFetch} from './sigeth.js';

export class TableManager {
    constructor(tableElement) {
        this.table = tableElement;
        this.tbody = this.table.querySelector('tbody');
        if (!this.tbody) return;

        this.isPaginated = this.table.dataset.paginated !== 'false';
        this.sortCol = null;
        this.sortAsc = true;

        if (window._currentTableSort) {
            this.sortCol = window._currentTableSort.col;
            this.sortAsc = window._currentTableSort.asc;
        }

        this.initSortHeaders();
        this.initClientSearch();
        this.table._tableManager = this;
    }

    initSortHeaders() {
        const headers = this.table.querySelectorAll('thead th');
        headers.forEach((th, index) => {
            if (th.hasAttribute('data-no-sort') || th.classList.contains('no-sort')) return;
            th.classList.add('sortable-header');

            if (!th.querySelector('[data-sort-indicator]')) {
                const spacer = document.createTextNode(' ');
                const indicator = document.createElement('span');
                indicator.className = 'sort-arrow';
                indicator.setAttribute('data-sort-indicator', 'true');
                indicator.textContent = '⇅';
                th.appendChild(spacer);
                th.appendChild(indicator);
            }

            if (!th.dataset.tmSortBound) {
                th.addEventListener('click', () => this.handleSort(index, th, headers));
                th.dataset.tmSortBound = '1';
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
                const indicator = h.querySelector('[data-sort-indicator]');
                if (indicator) indicator.textContent = '⇅';
            });
        }

        clickedTh.classList.remove('sorted-asc', 'sorted-desc');
        clickedTh.classList.add(this.sortAsc ? 'sorted-asc' : 'sorted-desc');
        const indicator = clickedTh.querySelector('[data-sort-indicator]');
        if (indicator) indicator.textContent = this.sortAsc ? '↑' : '↓';

        // Tablas principales paginadas: ordenamiento Server-Side
        if (this.isPaginated) {
            const sortField = clickedTh.dataset.sortField || clickedTh.dataset.field;
            if (!sortField) return;

            window._currentTableSort = {col: colIndex, asc: this.sortAsc};
            await fetchTablePage({
                page: 1,
                sort_field: sortField,
                sort_dir: this.sortAsc ? 'asc' : 'desc'
            }, this.table);
            return;
        }

        // Sub-tablas de detalle / modales (sin paginador): reordenamiento DOM sin HTML
        this.sortDomRows();
    }

    sortDomRows() {
        if (this.sortCol === null) return;
        const rows = Array.from(this.tbody.querySelectorAll('tr[data-row]'));
        if (rows.length === 0) return;

        rows.sort((rowA, rowB) => {
            const cellA = rowA.children[this.sortCol];
            const cellB = rowB.children[this.sortCol];
            const valA = cellA?.dataset?.sort ? String(cellA.dataset.sort).trim() : (cellA?.textContent.trim() || '');
            const valB = cellB?.dataset?.sort ? String(cellB.dataset.sort).trim() : (cellB?.textContent.trim() || '');
            const cmp = this.compareValues(valA, valB);
            return this.sortAsc ? cmp : -cmp;
        });

        rows.forEach(row => this.tbody.appendChild(row));
    }

    compareValues(a, b) {
        const isVersion = (s) => /^\d+(\.\d+)*$/.test(s);
        if (isVersion(a) && isVersion(b)) {
            const partsA = a.split('.').map(Number);
            const partsB = b.split('.').map(Number);
            const len = Math.max(partsA.length, partsB.length);
            for (let i = 0; i < len; i++) {
                const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
                if (diff !== 0) return diff;
            }
            return 0;
        }

        const numA = parseFloat(a.replace(/[^0-9.-]+/g, ''));
        const numB = parseFloat(b.replace(/[^0-9.-]+/g, ''));
        if (!Number.isNaN(numA) && !Number.isNaN(numB) && a !== '' && b !== '') {
            return numA - numB;
        }

        return a.localeCompare(b, undefined, {sensitivity: 'base'});
    }

    initClientSearch() {
        if (this.isPaginated) return;
        const container = this.table.closest('[data-table-wrapper]') || this.table.parentElement;
        const searchInput = container?.querySelector('[data-table-search]');
        if (!searchInput || searchInput.dataset.tmSearchBound) return;

        searchInput.addEventListener('input', (e) => {
            const query = e.target.value.toLowerCase().trim();
            const rows = this.tbody.querySelectorAll('tr[data-row]');
            let visibleCount = 0;

            rows.forEach(row => {
                const matches = !query || row.textContent.toLowerCase().includes(query);
                row.classList.toggle('hidden', !matches);
                if (matches) visibleCount++;
            });

            const emptyState = this.tbody.querySelector('[data-empty-row]');
            if (emptyState) {
                emptyState.classList.toggle('hidden', visibleCount > 0);
            }
        });

        searchInput.dataset.tmSearchBound = '1';
    }
}

export async function fetchTablePage(extraParams = {}, targetTable = null, callback = null) {
    const wrapper = document.getElementById('table-content-wrapper');
    if (!wrapper) {
        window.location.reload();
        return;
    }

    const table = targetTable || wrapper.querySelector('[data-managed-table]');
    const listUrl = table?.dataset?.listUrl || window.location.pathname;
    const requestUrl = new URL(listUrl, window.location.origin);

    const currentParams = new URLSearchParams(window.location.search);
    currentParams.forEach((value, key) => requestUrl.searchParams.set(key, value));

    const searchInput = document.getElementById('table-search');
    if (searchInput) {
        const query = searchInput.value.trim();
        if (query) requestUrl.searchParams.set('q', query);
        else requestUrl.searchParams.delete('q');
    }

    const inactiveSwitch = document.getElementById('show-inactive');
    if (inactiveSwitch) {
        requestUrl.searchParams.set('show_inactive', inactiveSwitch.checked);
    }

    Object.entries(extraParams).forEach(([key, val]) => {
        if (val !== null && val !== undefined && val !== '') {
            requestUrl.searchParams.set(key, val);
        } else {
            requestUrl.searchParams.delete(key);
        }
    });

    wrapper.classList.add('is-loading');

    try {
        const res = await apiFetch(requestUrl.toString());
        const html = res.type === 'json' ? (res.data.html || '') : res.html;
        const fullData = res.type === 'json' ? res.data : null;

        if (!html) return;
        wrapper.innerHTML = html;

        const newTable = wrapper.querySelector('[data-managed-table]');
        if (newTable) {
            const manager = new TableManager(newTable);
            if (window._currentTableSort) {
                const s = window._currentTableSort;
                const ths = newTable.querySelectorAll('thead th');
                if (ths[s.col]) {
                    ths[s.col].classList.add(s.asc ? 'sorted-asc' : 'sorted-desc');
                    const ind = ths[s.col].querySelector('[data-sort-indicator]');
                    if (ind) ind.textContent = s.asc ? '↑' : '↓';
                }
            }
            document.dispatchEvent(new CustomEvent('sigeth:table:updated', {
                detail: {table: newTable, manager, data: fullData}
            }));
        }

        if (typeof callback === 'function') callback(fullData);
    } catch (err) {
        if (err.message !== 'SESSION_EXPIRED') {
            console.error('Error al actualizar tabla:', err);
        }
    } finally {
        wrapper.classList.remove('is-loading');
    }
}

export function refreshCurrentTable(extraParams = {}, callback = null) {
    return fetchTablePage(extraParams, null, callback);
}

export function initTables(container = document) {
    container.querySelectorAll('[data-managed-table]').forEach(table => {
        if (!table._tableManager) new TableManager(table);
    });
}

// Delegación global de paginación Server-Side por atributo data-page
document.addEventListener('click', (e) => {
    const pageBtn = e.target.closest('[data-pagination-container] [data-page]');
    if (!pageBtn || pageBtn.disabled) return;

    e.preventDefault();
    const pageNumber = parseInt(pageBtn.dataset.page, 10) || 1;
    fetchTablePage({page: pageNumber});
});

document.addEventListener('change', (e) => {
    const input = e.target.closest('[data-pagination-container] [data-page-input]');
    if (!input) return;

    const min = parseInt(input.min, 10) || 1;
    const max = parseInt(input.max, 10) || min;
    const page = Math.min(Math.max(parseInt(input.value, 10) || min, min), max);
    fetchTablePage({page});
});

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const input = e.target.closest('[data-pagination-container] [data-page-input]');
    if (!input) return;

    e.preventDefault();
    const min = parseInt(input.min, 10) || 1;
    const max = parseInt(input.max, 10) || min;
    const page = Math.min(Math.max(parseInt(input.value, 10) || min, min), max);
    fetchTablePage({page});
});