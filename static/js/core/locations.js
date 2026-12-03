/**
 * SIGETH - Controlador del Submódulo de Ubicaciones Geográficas (Core)
 * ES6+ Modular, sin HTML en JS y conectado a TableManager y sigeth.js.
 */
import {
    openAjaxModal,
    submitAjaxForm,
    toggleStatusAjax,
    showToast
} from '../sigeth.js';

const LEVEL_BUTTON_LABELS = {
    '1': 'NUEVO PAÍS',
    '2': 'NUEVA PROVINCIA',
    '3': 'NUEVA CIUDAD',
    '4': 'NUEVA PARROQUIA'
};

class LocationController {
    constructor() {
        this.searchInput = document.getElementById('table-search');
        this.showInactiveInput = document.getElementById('show-inactive');
        this.createBtn = document.getElementById('btn-create-location');
        this.createBtnLabel = document.getElementById('btn-create-location-label');
        this.searchTimer = null;
        this.isOpeningModal = false;
        this.currentFilters = {
            level: '1',
            parent_id: null,
            sort_field: 'name',
            sort_dir: 'asc',
            page: 1
        };
    }

    init() {
        const urlParams = new URLSearchParams(window.location.search);
        const levelIndicator = document.getElementById('server-level-indicator');
        const parentIndicator = document.getElementById('server-parent-indicator');

        const initialLevel = levelIndicator?.value || urlParams.get('level') || '1';
        const initialParent = parentIndicator?.value || urlParams.get('parent_id') || null;

        this.currentFilters.level = initialParent ? null : initialLevel;
        this.currentFilters.parent_id = initialParent || null;
        this.currentFilters.sort_field = urlParams.get('sort_field') || 'name';
        this.currentFilters.sort_dir = urlParams.get('sort_dir') || 'asc';
        this.currentFilters.page = Number(urlParams.get('page')) || 1;

        this.bindServerSearch();
        this.bindShowInactive();
        this.bindUppercaseInputs();
        this.bindStatCards();
        this.bindActions();
        this.bindForms();
        this.syncSortUI();
        this.syncLevelUI(initialLevel, initialParent);
    }

    syncLevelUI(level, parentId = null) {
        const normalizedLevel = String(level || '1');

        document.querySelectorAll('#location-stats-row .stat-card').forEach((card) => {
            const cardLevel = card.dataset.level;
            card.classList.toggle('opacity-low', String(cardLevel) !== normalizedLevel);
        });

        if (this.createBtnLabel) {
            this.createBtnLabel.textContent = LEVEL_BUTTON_LABELS[normalizedLevel] || 'NUEVA UBICACIÓN';
        }

        if (this.createBtn) {
            const baseUrl = this.createBtn.dataset.baseCreateUrl;
            if (baseUrl) {
                const url = new URL(baseUrl, window.location.origin);
                if (parentId) {
                    url.searchParams.set('parent_id', parentId);
                } else {
                    url.searchParams.set('level', normalizedLevel);
                }
                this.createBtn.dataset.modalUrl = `${url.pathname}${url.search}`;
            }
        }
    }

    updateDashboardCounters(stats) {
        if (!stats) return;
        const map = {
            'stat-country': stats.stats_country ?? stats.country,
            'stat-province': stats.stats_province ?? stats.province,
            'stat-city': stats.stats_city ?? stats.city,
            'stat-parish': stats.stats_parish ?? stats.parish
        };

        Object.entries(map).forEach(([id, val]) => {
            const el = document.getElementById(id);
            if (el && val !== undefined && val !== null) {
                el.textContent = val;
            }
        });
    }

    async reloadTable(extraParams = {}) {
        Object.assign(this.currentFilters, extraParams);

        const url = new URL(window.location.pathname, window.location.origin);
        if (this.currentFilters.parent_id) {
            url.searchParams.set('parent_id', this.currentFilters.parent_id);
        } else {
            url.searchParams.set('level', this.currentFilters.level || '1');
        }

        const q = this.searchInput ? this.searchInput.value.trim() : '';
        if (q) url.searchParams.set('q', q);

        if (this.showInactiveInput && this.showInactiveInput.checked) {
            url.searchParams.set('show_inactive', 'true');
        }

        if (this.currentFilters.sort_field) {
            url.searchParams.set('sort_field', this.currentFilters.sort_field);
            url.searchParams.set('sort_dir', this.currentFilters.sort_dir || 'asc');
        }

        if (this.currentFilters.page && Number(this.currentFilters.page) > 1) {
            url.searchParams.set('page', this.currentFilters.page);
        }

        window.history.replaceState({}, '', `${url.pathname}${url.search}`);

        try {
            const response = await fetch(`${url.pathname}${url.search}`, {
                headers: {'X-Requested-With': 'XMLHttpRequest'}
            });
            const data = await response.json();

            const wrapper = document.getElementById('table-content-wrapper');
            if (wrapper && data.html) {
                wrapper.innerHTML = data.html;
            }
            this.syncSortUI();

            const levelIndicator = document.getElementById('server-level-indicator');
            const parentIndicator = document.getElementById('server-parent-indicator');
            const activeLevel = data.current_display_level || levelIndicator?.value || this.currentFilters.level || '1';
            const activeParent = (data.active_parent_id !== undefined ? data.active_parent_id : parentIndicator?.value) || this.currentFilters.parent_id || null;

            this.syncLevelUI(activeLevel, activeParent);

            if (data.stats) {
                this.updateDashboardCounters(data.stats);
            }
        } catch (err) {
            console.error('Error cargando ubicaciones:', err);
        }
    }

    bindServerSearch() {
        if (!this.searchInput) return;

        this.searchInput.addEventListener('input', () => {
            clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                this.reloadTable({page: 1});
            }, 300);
        });
    }

    bindShowInactive() {
        if (!this.showInactiveInput) return;

        this.showInactiveInput.addEventListener('change', () => {
            this.reloadTable({page: 1});
        });
    }

    bindUppercaseInputs() {
        document.addEventListener('input', (event) => {
            const input = event.target;
            if (!input || input.dataset.uppercase !== 'true') return;

            const start = input.selectionStart;
            const end = input.selectionEnd;
            const cleanValue = input.value.replace(/^\s+/, '').toUpperCase();

            if (input.value !== cleanValue) {
                const diff = input.value.length - cleanValue.length;
                input.value = cleanValue;
                if (typeof start === 'number' && typeof end === 'number') {
                    const nextPos = Math.max(0, start - diff);
                    input.setSelectionRange(nextPos, nextPos);
                }
            }
        });
    }

    bindStatCards() {
        document.querySelectorAll('#location-stats-row .stat-card').forEach((card) => {
            card.addEventListener('click', () => {
                const level = card.dataset.level || '1';
                this.currentFilters.level = level;
                this.currentFilters.parent_id = null;
                this.syncLevelUI(level, null);
                this.reloadTable({page: 1, level, parent_id: null});
            });
        });
    }

    bindActions() {
        document.addEventListener('click', (event) => {
            // Paginación server-side
            const pageLink = event.target.closest('.pagination-nav a[data-page]');
            if (pageLink) {
                event.preventDefault();
                const page = Number(pageLink.dataset.page) || 1;
                this.reloadTable({page});
                return;
            }

            // Ordenamiento de columnas server-side
            const sortTh = event.target.closest('#locations-table thead th[data-field]');
            if (sortTh) {
                event.preventDefault();
                const field = sortTh.dataset.field;
                const nextDir = (this.currentFilters.sort_field === field && this.currentFilters.sort_dir === 'asc')
                    ? 'desc'
                    : 'asc';
                this.reloadTable({sort_field: field, sort_dir: nextDir, page: 1});
                return;
            }

            const trigger = event.target.closest('[data-action]');
            if (!trigger) return;

            const action = trigger.dataset.action;

            if (action === 'create-location' || action === 'open-location-modal') {
                event.preventDefault();
                if (this.isOpeningModal) return;
                const url = trigger.dataset.modalUrl;
                if (url) {
                    this.isOpeningModal = true;
                    openAjaxModal(url, () => {
                        this.isOpeningModal = false;
                        const nameInput = document.getElementById('id_location_name');
                        if (nameInput) {
                            nameInput.value = nameInput.value.trim();
                            nameInput.focus();
                        }
                    }).finally(() => {
                        this.isOpeningModal = false;
                    });
                }
                return;
            }

            if (action === 'toggle-location-status') {
                event.preventDefault();
                const url = trigger.dataset.toggleUrl;
                const itemName = trigger.dataset.itemName;
                const isActive = trigger.dataset.isActive === 'true';

                if (url) {
                    toggleStatusAjax(url, itemName, isActive, (data) => {
                        if (data?.new_stats) this.updateDashboardCounters(data.new_stats);
                        this.reloadTable();
                    });
                }
                return;
            }

            if (action === 'filter-parent') {
                event.preventDefault();
                const parentId = trigger.dataset.parentId;
                this.currentFilters.parent_id = parentId;
                this.currentFilters.level = null;
                this.reloadTable({page: 1, parent_id: parentId, level: null});
                return;
            }

            if (action === 'filter-level') {
                event.preventDefault();
                const level = trigger.dataset.level || '1';
                this.currentFilters.level = level;
                this.currentFilters.parent_id = null;
                this.syncLevelUI(level, null);
                this.reloadTable({page: 1, level, parent_id: null});
                return;
            }

            if (action === 'export-excel' || action === 'export-pdf') {
                event.preventDefault();
                this.exportLocationsTable(action === 'export-excel' ? 'excel' : 'pdf');
            }
        });
    }

    bindForms() {
        document.addEventListener('submit', (event) => {
            const form = event.target;
            if (!form || form.id !== 'locationForm') return;

            submitAjaxForm(event, (data) => {
                if (data?.new_stats) this.updateDashboardCounters(data.new_stats);
                this.reloadTable();
            });
        });
    }

    async loadScriptOnce(src) {
        if (document.querySelector(`script[src="${src}"]`)) return;
        await new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }

    extractTableData() {
        const table = document.getElementById('locations-table');
        if (!table) return {headers: [], rows: [], title: 'Reporte', filename: 'Reporte'};

        const headers = Array.from(table.querySelectorAll('thead th'))
            .filter(th => !th.classList.contains('actions'))
            .map(th => th.textContent.replace(/[⇅↑↓]/g, '').trim());

        const rows = Array.from(table.querySelectorAll('tbody tr[data-row]')).map(tr =>
            Array.from(tr.querySelectorAll('td'))
                .filter(td => !td.classList.contains('actions'))
                .map(td => td.textContent.trim())
        );

        return {
            headers,
            rows,
            title: table.dataset.title || 'Reporte de Ubicaciones Geográficas',
            filename: table.dataset.filename || 'Reporte_Ubicaciones'
        };
    }

    syncSortUI() {
        const table = document.getElementById('locations-table');
        if (!table) return;

        table.querySelectorAll('thead th[data-field]').forEach((th) => {
            th.classList.remove('sorted-asc', 'sorted-desc');
            const indicator = th.querySelector('[data-sort-indicator]');

            if (th.dataset.field === this.currentFilters.sort_field) {
                const isDesc = this.currentFilters.sort_dir === 'desc';
                th.classList.add(isDesc ? 'sorted-desc' : 'sorted-asc');
                if (indicator) indicator.textContent = isDesc ? '↓' : '↑';
            } else if (indicator) {
                indicator.textContent = '⇅';
            }
        });
    }

    async exportLocationsTable(format) {
        const {headers, rows, title, filename} = this.extractTableData();
        if (!rows.length) {
            showToast('No existen registros en pantalla para exportar.', 'warning');
            return;
        }

        if (format === 'excel') {
            const excelUrl = document.body.dataset.exceljsUrl;
            if (excelUrl && !window.ExcelJS) await this.loadScriptOnce(excelUrl);

            const workbook = new window.ExcelJS.Workbook();
            const sheet = workbook.addWorksheet('Ubicaciones');
            sheet.addRow(headers).font = {bold: true};
            rows.forEach(r => sheet.addRow(r));
            sheet.columns.forEach(col => {
                col.width = 26;
            });

            const buffer = await workbook.xlsx.writeBuffer();
            const blob = new Blob([buffer], {
                type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
            });
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = `${filename}.xlsx`;
            link.click();
            URL.revokeObjectURL(link.href);
            return;
        }

        const jspdfUrl = document.body.dataset.jspdfUrl;
        const autoTableUrl = document.body.dataset.jspdfAutotableUrl;
        if (jspdfUrl && !window.jspdf) await this.loadScriptOnce(jspdfUrl);
        if (autoTableUrl && !window.jspdf?.jsPDF?.API?.autoTable) await this.loadScriptOnce(autoTableUrl);

        const {jsPDF} = window.jspdf;
        const doc = new jsPDF({orientation: 'portrait', unit: 'pt', format: 'a4'});
        doc.setFontSize(13);
        doc.text(title, 40, 40);
        doc.autoTable({
            head: [headers],
            body: rows,
            startY: 58,
            styles: {fontSize: 9}
        });
        doc.save(`${filename}.pdf`);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const controller = new LocationController();
    controller.init();
});