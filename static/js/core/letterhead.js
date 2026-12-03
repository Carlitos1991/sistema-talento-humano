/**
 * SIGETH - Manejo de Configuración General e Identidad Gráfica
 * ES6 Module: Modal AJAX en #modal-root, Dropzones con preview y guardado vía fetch.
 */
import {submitAjaxForm} from '../sigeth.js';

document.addEventListener('DOMContentLoaded', () => {
    const modalRoot = document.getElementById('modal-root');
    if (!modalRoot) return;

    const observer = new MutationObserver(() => {
        const form = document.getElementById('systemConfigForm');
        if (form && !form.dataset.initialized) {
            form.dataset.initialized = 'true';
            initConfigurationForm(form);
        }
    });
    observer.observe(modalRoot, {childList: true, subtree: true});

    document.addEventListener('submit', async (event) => {
        const form = event.target;
        if (!form || form.id !== 'systemConfigForm') return;
        event.preventDefault();
        event.stopPropagation();
        await submitAjaxForm(form, () => {
            window.setTimeout(() => {
                window.location.reload();
            }, 600);
        });
    }, true);
});

function initConfigurationForm(form) {
    initDropzone('dropzoneLogo', 'placeholderLogo', 'previewBoxLogo', 'imgPreviewLogo', 'filenameLogo', 'btnChangeLogo');
    initDropzone('dropzoneWatermark', 'placeholderWatermark', 'previewBoxWatermark', 'imgPreviewWatermark', 'filenameWatermark', 'btnChangeWatermark');
    initDropzone('dropzoneLetterhead', 'placeholderLetterhead', 'previewBoxLetterhead', 'imgPreviewLetterhead', 'filenameLetterhead', 'btnChangeLetterhead');

    bindColorHexLabel(form.querySelector('input[name="primary_color"]'), 'hexLabelPrimary');
    bindColorHexLabel(form.querySelector('input[name="secondary_color"]'), 'hexLabelSecondary');
    bindColorHexLabel(form.querySelector('input[name="sidebar_bg_color"]'), 'hexLabelSidebar');
}

function bindColorHexLabel(input, labelId) {
    const label = document.getElementById(labelId);
    if (!input || !label) return;
    input.addEventListener('input', () => {
        label.textContent = input.value.toUpperCase();
    });
}

function initDropzone(dropzoneId, placeholderId, previewBoxId, imgPreviewId, filenameId, changeBtnId) {
    const dropzone = document.getElementById(dropzoneId);
    if (!dropzone) return;

    const input = dropzone.querySelector('input[type="file"]');
    const placeholder = document.getElementById(placeholderId);
    const previewBox = document.getElementById(previewBoxId);
    const imgPreview = document.getElementById(imgPreviewId);
    const filename = document.getElementById(filenameId);
    const changeBtn = document.getElementById(changeBtnId);

    if (!input || !placeholder || !previewBox || !imgPreview) return;

    if (changeBtn) {
        changeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            input.click();
        });
    }

    input.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            imgPreview.src = event.target.result;
            if (filename) filename.textContent = file.name;
            placeholder.classList.add('d-none');
            previewBox.classList.remove('d-none');
        };
        reader.readAsDataURL(file);
    });

    ['dragenter', 'dragover'].forEach((eventName) => {
        dropzone.addEventListener(eventName, () => dropzone.classList.add('dragover'), false);
    });

    ['dragleave', 'drop'].forEach((eventName) => {
        dropzone.addEventListener(eventName, () => dropzone.classList.remove('dragover'), false);
    });
}