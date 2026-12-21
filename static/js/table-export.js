/**
 * =========================================================================
 * SIGETH - EXPORTADOR UNIVERSAL DE TABLAS (EXCEL NATIVO & PDF)
 * Desacoplado de estado global: lee filtros desde el DOM ([data-filter-form],
 * inputs [data-filter-param], #table-search, #show-inactive) y carga
 * librerías desde static/vendor/.
 * =========================================================================
 */

const loadedScripts = new Map();

function loadVendorScript(url) {
    if (!url) {
        return Promise.reject(new Error('Ruta de librería vendor no configurada en <body>.'));
    }
    if (loadedScripts.has(url)) {
        return loadedScripts.get(url);
    }
    const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.onload = resolve;
        script.onerror = () => {
            loadedScripts.delete(url);
            reject(new Error(`No se pudo cargar el recurso local: ${url}`));
        };
        document.head.appendChild(script);
    });
    loadedScripts.set(url, promise);
    return promise;
}

async function ensureExcelJS() {
    if (window.ExcelJS) return;
    await loadVendorScript(document.body.dataset.exceljsUrl);
}

async function ensureJsPDF() {
    if (window.jspdf?.jsPDF?.API?.autoTable) return;
    if (!window.jspdf) {
        await loadVendorScript(document.body.dataset.jspdfUrl);
    }
    if (!window.jspdf?.jsPDF?.API?.autoTable) {
        await loadVendorScript(document.body.dataset.jspdfAutotableUrl);
    }
}

function getCleanText(element) {
    if (element.dataset?.exportValue !== undefined) {
        return element.dataset.exportValue.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    }

    const clone = element.cloneNode(true);

    const personDetails = clone.querySelector('[data-role="person-details"], .person-details');
    if (personDetails) {
        const name = personDetails.querySelector('h4')?.textContent?.trim() || '';
        const doc = personDetails.querySelector('p')?.textContent?.trim().replace(/\s+/g, ' ') || '';
        return (name + (doc ? ' - ' + doc : '')).replace(/[\r\n\t]+/g, ' ').trim();
    }

    const garbage = clone.querySelectorAll(
        '[data-no-export="true"], i, svg, button, img, .sort-arrow, .btn, .avatar-wrapper, .person-avatar, .person-avatar-placeholder'
    );
    garbage.forEach((el) => el.remove());

    return clone.textContent.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function getTableMetadata(table) {
    const title = table.dataset.title || document.querySelector('h1')?.textContent?.trim() || 'Reporte';
    const filename = table.dataset.filename || title.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
    return {title, filename};
}

function getExportableColumnIndices(table) {
    const ths = Array.from(table.querySelectorAll('thead th'));
    const validIndices = [];

    ths.forEach((th, index) => {
        const text = getCleanText(th).toLowerCase();
        const isActions = th.dataset.colType === 'actions' || th.classList.contains('actions') || text.includes('accion');
        const isExcluded = th.dataset.noExport === 'true'

        if (!isActions && !isExcluded) {
            validIndices.push(index);
        }
    });

    return validIndices;
}

function getTableData(table) {
    const validIndices = getExportableColumnIndices(table);
    const ths = Array.from(table.querySelectorAll('thead th'));
    const headers = [validIndices.map((idx) => getCleanText(ths[idx]))];
    const body = [];

    const sourceRows = table._tableManager?.currentRows
        ? table._tableManager.currentRows
        : Array.from(table.querySelectorAll('tbody tr')).filter((tr) => !tr.hidden && tr.dataset.emptyRow !== 'true');

    sourceRows.forEach((tr) => {
        if (tr.dataset.emptyRow === 'true' || tr.textContent.includes('No se encontraron registros')) return;
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length > 0) {
            body.push(validIndices.map((idx) => (tds[idx] ? getCleanText(tds[idx]) : '')));
        }
    });

    return {headers, body};
}

function collectActiveFilters(table) {
    const params = new URLSearchParams(window.location.search);
    const wrapper = table.closest('[data-table-wrapper]') || table.parentElement;

    // 1. Formularios de filtros vinculados mediante data-filter-form o filtros de la vista
    const filterForms = document.querySelectorAll('form[data-filter-form]');
    filterForms.forEach((form) => {
        new FormData(form).forEach((value, key) => {
            params.delete(key);
            if (value !== null && String(value).trim() !== '') {
                params.set(key, String(value).trim());
            }
        });
    });

    // 2. Inputs de búsqueda / filtro dentro del contenedor de la tabla ([data-filter-param])
    if (wrapper) {
        wrapper.querySelectorAll('input[data-filter-param], select[data-filter-param]').forEach((field) => {
            const key = field.dataset.filterParam;
            const val = field.value?.trim();
            params.delete(key);
            if (val && val !== 'all') {
                params.set(key, val);
            }
        });
    }

    // 3. Búsqueda global y switch de inactivos (sin data-filter-param)
    const searchInput = document.getElementById('table-search');
    if (searchInput) {
        const q = searchInput.value.trim();
        if (q) params.set('q', q);
        else params.delete('q');
    }

    const inactiveSwitch = document.getElementById('show-inactive');
    if (inactiveSwitch) {
        params.set('show_inactive', inactiveSwitch.checked);
    }

    const parentId = table.dataset.parentId?.trim();
    if (parentId) {
        params.set('parent_id', parentId);
    } else {
        params.delete('parent_id');
    }

    params.set('partial', 'true');
    params.delete('page');
    params.set('export', 'true');
    return params;
}

async function getAllRowsFromServer(table) {
    const listUrl = table.dataset.listUrl;
    if (!listUrl) return null;

    const params = collectActiveFilters(table);

    try {
        const resp = await fetch(`${listUrl}?${params.toString()}`, {
            headers: {'X-Requested-With': 'XMLHttpRequest'}
        });
        if (!resp.ok) return null;

        const contentType = (resp.headers.get('content-type') || '').toLowerCase();
        const html = contentType.includes('application/json')
            ? ((await resp.json()).html || '')
            : await resp.text();
        if (!html) return null;

        const doc = new DOMParser().parseFromString(html, 'text/html');
        const rows = Array.from(doc.querySelectorAll('tbody tr')).filter(
            (tr) => tr.dataset.emptyRow !== 'true' && !tr.textContent.includes('No se encontraron') && tr.querySelectorAll('td').length > 1
        );
        if (!rows.length) return null;

        const targetTable = doc.querySelector('table') || table;
        const validIndices = getExportableColumnIndices(targetTable);
        const ths = Array.from(targetTable.querySelectorAll('thead th'));
        const headers = [validIndices.map((idx) => getCleanText(ths[idx]))];

        const body = rows.map((tr) => {
            const tds = Array.from(tr.querySelectorAll('td'));
            return validIndices.map((idx) => (tds[idx] ? getCleanText(tds[idx]) : ''));
        });

        return {headers, body};
    } catch (e) {
        console.error('Error al obtener datos del servidor para exportación:', e);
        return null;
    }
}

function setButtonLoading(btn, isLoading, defaultLabel) {
    if (!btn) return;
    btn.disabled = isLoading;
    const icon = btn.querySelector('i');
    const label = btn.querySelector('span');

    if (icon) {
        icon.dataset.originalClass = icon.dataset.originalClass || icon.className;
        icon.className = isLoading ? 'fas fa-spinner fa-spin' : icon.dataset.originalClass;
    }
    if (label) {
        label.textContent = isLoading ? 'Generando...' : defaultLabel;
    }
}

function splitEmployeeColumn(headers, body) {
    if (!headers?.[0]?.[0]?.toLowerCase().includes('empleado')) {
        return {headers, body};
    }

    const nextHeaders = [headers[0].slice()];
    nextHeaders[0].splice(0, 1, 'Cédula', 'Apellidos', 'Nombres');

    const nextBody = body.map((row) => {
        const empStr = row[0] || '';
        let cedula = '';
        let fullName = empStr;

        if (empStr.includes('CI:')) {
            const parts = empStr.split('CI:');
            fullName = parts[0].trim();
            cedula = parts[1].trim();
        } else if (empStr.includes('-')) {
            const parts = empStr.split('-');
            fullName = parts[0].trim();
            cedula = parts[1].trim();
        }

        const tokens = fullName.split(' ').filter((t) => t.trim().length > 0);
        let apellidos = '';
        let nombres = '';
        if (tokens.length >= 4) {
            apellidos = tokens.slice(0, 2).join(' ');
            nombres = tokens.slice(2).join(' ');
        } else if (tokens.length === 3) {
            apellidos = tokens.slice(0, 2).join(' ');
            nombres = tokens[2];
        } else if (tokens.length === 2) {
            apellidos = tokens[0];
            nombres = tokens[1];
        } else {
            apellidos = fullName;
        }

        return [cedula, apellidos, nombres, ...row.slice(1)];
    });

    return {headers: nextHeaders, body: nextBody};
}

export async function exportTableToExcel(table, triggerBtn = null) {
    const {filename, title} = getTableMetadata(table);
    setButtonLoading(triggerBtn, true, 'Excel');

    try {
        const allData = await getAllRowsFromServer(table);
        const rawData = allData || getTableData(table);
        const {headers, body} = splitEmployeeColumn(rawData.headers, rawData.body);

        await ensureExcelJS();

        const totalCols = headers?.[0]?.length || 7;
        const today = new Date().toLocaleDateString();
        const primaryHex = (getComputedStyle(document.documentElement).getPropertyValue('--primary-color').trim() || '#203c7d')
            .replace('#', '')
            .toUpperCase();
        const PRIMARY_ARGB = `FF${primaryHex.padStart(6, '0')}`;

        const wb = new ExcelJS.Workbook();
        wb.creator = 'SIGETH - Municipio de Loja';
        wb.created = new Date();

        const ws = wb.addWorksheet('Datos', {views: [{showGridLines: true}]});
        const colWidths = [17, 27, 27, 15, 22, 22, 45];
        ws.columns = Array.from({length: totalCols}, (_, i) => ({width: colWidths[i] || 22}));

        const thin = {style: 'thin', color: {argb: 'FF000000'}};
        const allBorders = {top: thin, left: thin, bottom: thin, right: thin};

        const addBanner = (rowNum, text, font, align, height) => {
            ws.mergeCells(rowNum, 1, rowNum, totalCols);
            const cell = ws.getCell(rowNum, 1);
            cell.value = text;
            cell.font = font;
            cell.alignment = {horizontal: align, vertical: 'middle'};
            ws.getRow(rowNum).height = height;
        };

        addBanner(1, 'MUNICIPIO DE LOJA', {
            name: 'Arial',
            size: 14,
            bold: true,
            color: {argb: PRIMARY_ARGB}
        }, 'center', 28);
        addBanner(2, `Reporte: ${title.toUpperCase()}`, {
            name: 'Arial',
            size: 11,
            bold: true,
            color: {argb: 'FF334155'}
        }, 'center', 20);
        addBanner(3, `Fecha de generación: ${today}`, {
            name: 'Arial',
            size: 8.5,
            color: {argb: 'FF64748B'}
        }, 'right', 18);

        const headerRow = ws.getRow(4);
        headerRow.height = 24;
        headers[0].forEach((text, i) => {
            const cell = headerRow.getCell(i + 1);
            cell.value = text;
            cell.font = {name: 'Arial', size: 10, bold: true, color: {argb: 'FFFFFFFF'}};
            cell.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: PRIMARY_ARGB}};
            cell.alignment = {horizontal: 'center', vertical: 'middle', wrapText: true};
            cell.border = allBorders;
        });

        body.forEach((row, r) => {
            const excelRow = ws.getRow(5 + r);
            excelRow.height = 22;
            row.forEach((text, c) => {
                const cell = excelRow.getCell(c + 1);
                cell.value = text !== null && text !== undefined ? String(text) : '';
                cell.numFmt = '@';
                cell.font = {name: 'Arial', size: 9};
                cell.border = allBorders;
                cell.alignment = {
                    horizontal: [0, 3, 4, 5].includes(c) ? 'center' : 'left',
                    vertical: 'middle'
                };
            });
        });

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${filename}.xlsx`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
        setButtonLoading(triggerBtn, false, 'Excel');
    }
}

export async function exportTableToPDF(table, triggerBtn = null) {
    setButtonLoading(triggerBtn, true, 'PDF');

    try {
        await ensureJsPDF();

        const {jsPDF} = window.jspdf;
        const {title, filename} = getTableMetadata(table);
        const allData = await getAllRowsFromServer(table);
        const {headers, body} = allData || getTableData(table);

        const doc = new jsPDF({orientation: body.length > 20 ? 'landscape' : 'portrait'});
        doc.setFontSize(13);
        doc.text(title, 14, 15);
        doc.setFontSize(9);
        doc.text(`Generado el: ${new Date().toLocaleDateString()}`, 14, 22);
        doc.autoTable({
            head: headers,
            body,
            startY: 27,
            theme: 'grid',
            styles: {fontSize: 8, cellPadding: 3},
            headStyles: {fillColor: [32, 60, 125]},
            alternateRowStyles: {fillColor: [248, 250, 252]}
        });
        doc.save(`${filename}.pdf`);
    } finally {
        setButtonLoading(triggerBtn, false, 'PDF');
    }
}

export function initTableExports(root = document) {
    const template = document.getElementById('table-export-buttons-template');
    if (!template) return;

    const tables = root.querySelectorAll('table[data-exportable="true"], table.exportable-table');
    tables.forEach((table) => {
        const wrapper = table.closest('[data-table-wrapper], .content-table');
        const controls = wrapper ? wrapper.querySelector('[data-role="table-controls"], .table-controls') : null;
        if (!controls || controls.dataset.manualExport === 'true') return;

        // Si ya existen botones (inyectados o manuales), no los duplica
        if (controls.querySelector('[data-role="export-buttons"]')) return;

        const fragment = template.content.cloneNode(true);
        const btnContainer = fragment.querySelector('[data-role="export-buttons"]');
        controls.insertBefore(btnContainer, controls.firstChild);
    });
}

// Delegación global para todas las tablas del sistema
document.addEventListener('click', (e) => {
    const excelBtn = e.target.closest('[data-action="export-excel"]');
    const pdfBtn = e.target.closest('[data-action="export-pdf"]');
    const btn = excelBtn || pdfBtn;
    if (!btn) return;

    const wrapper = btn.closest('[data-table-wrapper], .content-table, #table-app');
    const table = wrapper?.querySelector(
        'table[data-exportable="true"], table.exportable-table, table[data-managed-table]'
    );
    if (!table) return;

    e.preventDefault();
    if (excelBtn) exportTableToExcel(table, excelBtn);
    if (pdfBtn) exportTableToPDF(table, pdfBtn);
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initTableExports());
} else {
    initTableExports();
}