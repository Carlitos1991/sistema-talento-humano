/**
 * SIGETH - Controlador del Submódulo de Catálogos (Core)
 * ES6+ Modular, sin HTML en JS y conectado a TableManager y sigeth.js.
 */
import {
    openAjaxModal,
    submitAjaxForm,
    toggleStatusAjax,
    refreshCurrentTable,
    showToast
} from '../sigeth.js';
import {fetchTablePage} from '../table-manager.js';

class CatalogController {
    constructor() {
        this.searchInput = document.getElementById('table-search');
        this.searchTimer = null;
        this.activeItemsListUrl = null;
    }

    init() {
        this.bindServerSearch();
        this.bindUppercaseInputs();
        this.bindActions();
        this.bindForms();
    }

    bindServerSearch() {
        if (!this.searchInput) return;

        this.searchInput.addEventListener('input', () => {
            clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                fetchTablePage({page: 1});
            }, 300);
        });
    }

    bindUppercaseInputs() {
        document.addEventListener('input', (event) => {
            const input = event.target;
            if (!input || input.dataset.uppercase !== 'true') return;

            const start = input.selectionStart;
            const end = input.selectionEnd;
            const upperValue = input.value.toUpperCase();

            if (input.value !== upperValue) {
                input.value = upperValue;
                if (typeof start === 'number' && typeof end === 'number') {
                    input.setSelectionRange(start, end);
                }
            }
        });
    }

    bindActions() {
        document.addEventListener('click', (event) => {
            const trigger = event.target.closest('[data-action]');
            if (!trigger) return;

            const action = trigger.dataset.action;

            if (action === 'toggle-catalog') {
                event.preventDefault();
                const isActive = trigger.dataset.status === 'true';
                toggleStatusAjax(trigger.dataset.url, trigger.dataset.name, isActive);
                return;
            }

            if (action === 'add-item' || action === 'edit-item') {
                event.preventDefault();
                this.activeItemsListUrl = trigger.dataset.itemsListUrl || null;
                openAjaxModal(trigger.dataset.modalUrl);
                return;
            }

            if (action === 'toggle-item') {
                event.preventDefault();
                const isActive = trigger.dataset.status === 'true';
                const listUrl = trigger.dataset.itemsListUrl;

                toggleStatusAjax(trigger.dataset.url, trigger.dataset.name, isActive, () => {
                    refreshCurrentTable();
                    if (listUrl) openAjaxModal(listUrl);
                });
                return;
            }

            if (action === 'export-excel' || action === 'export-pdf') {
                event.preventDefault();
                this.exportCatalogsTable(action === 'export-excel' ? 'excel' : 'pdf');
            }
        });
    }

    bindForms() {
        document.addEventListener('submit', (event) => {
            const form = event.target;
            if (!form) return;

            if (form.id === 'catalogForm') {
                submitAjaxForm(event, () => {
                    refreshCurrentTable();
                });
                return;
            }

            if (form.id === 'catalogItemForm') {
                const returnListUrl = this.activeItemsListUrl;
                this.activeItemsListUrl = null;

                submitAjaxForm(event, () => {
                    refreshCurrentTable();
                    if (returnListUrl) {
                        openAjaxModal(returnListUrl);
                    }
                });
            }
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
        const table = document.getElementById('catalogs-table');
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
            title: table.dataset.title || 'Reporte de Catálogos',
            filename: table.dataset.filename || 'Reporte_Catalogos'
        };
    }

    async exportCatalogsTable(format) {
        const {headers, rows, title, filename} = this.extractTableData();
        if (!rows.length) {
            showToast('No existen registros en pantalla para exportar.', 'warning');
            return;
        }

        if (format === 'excel') {
            const excelUrl = document.body.dataset.exceljsUrl;
            if (excelUrl && !window.ExcelJS) await this.loadScriptOnce(excelUrl);

            const workbook = new window.ExcelJS.Workbook();
            const sheet = workbook.addWorksheet('Catálogos');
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
    const controller = new CatalogController();
    controller.init();
});