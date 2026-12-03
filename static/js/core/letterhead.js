/**
 * SIGETH - Manejo de Configuración General e Identidad Gráfica
 * Vanilla JS: Modal interactivo y Drag & Drop con preview instantáneo.
 */

document.addEventListener('DOMContentLoaded', () => {
    initConfigurationModal();
    initDropzone('dropzoneLogo', 'placeholderLogo', 'previewBoxLogo', 'imgPreviewLogo', 'filenameLogo');
    initDropzone('dropzoneWatermark', 'placeholderWatermark', 'previewBoxWatermark', 'imgPreviewWatermark', 'filenameWatermark');
    initDropzone('dropzoneLetterhead', 'placeholderLetterhead', 'previewBoxLetterhead', 'imgPreviewLetterhead', 'filenameLetterhead');
});

function initConfigurationModal() {
    const modal = document.getElementById('configGeneralModal');
    const openBtn = document.getElementById('btn-open-config-modal');
    const closeHeaderBtn = document.getElementById('btnCloseConfigModalHeader');
    const cancelFooterBtn = document.getElementById('btnCancelConfigModal');

    if (!modal) return;

    const closeModal = (e) => {
        if (e) e.preventDefault();
        modal.classList.add('hidden');
    };

    if (openBtn) {
        openBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const effectiveDateInput = modal.querySelector('input[name="effective_date"]');
            if (effectiveDateInput) {
                const today = new Date();
                const yyyy = today.getFullYear();
                const mm = String(today.getMonth() + 1).padStart(2, '0');
                const dd = String(today.getDate()).padStart(2, '0');
                effectiveDateInput.value = `${yyyy}-${mm}-${dd}`;
            }
            modal.classList.remove('hidden');
        });
    }

    if (closeHeaderBtn) closeHeaderBtn.addEventListener('click', closeModal);
    if (cancelFooterBtn) cancelFooterBtn.addEventListener('click', closeModal);

    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeModal();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
            closeModal();
        }
    });
}

function initDropzone(dropzoneId, placeholderId, previewBoxId, imgPreviewId, filenameId) {
    const dropzone = document.getElementById(dropzoneId);
    if (!dropzone) return;

    const input = dropzone.querySelector('input[type="file"]');
    const placeholder = document.getElementById(placeholderId);
    const previewBox = document.getElementById(previewBoxId);
    const imgPreview = document.getElementById(imgPreviewId);
    const filename = document.getElementById(filenameId);

    if (!input || !placeholder || !previewBox || !imgPreview) return;

    input.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (event) => {
                imgPreview.src = event.target.result;
                if (filename) filename.textContent = file.name;
                placeholder.classList.add('d-none');
                previewBox.classList.remove('d-none');
            };
            reader.readAsDataURL(file);
        }
    });

    ['dragenter', 'dragover'].forEach((eventName) => {
        dropzone.addEventListener(eventName, () => dropzone.classList.add('dragover'), false);
    });

    ['dragleave', 'drop'].forEach((eventName) => {
        dropzone.addEventListener(eventName, () => dropzone.classList.remove('dragover'), false);
    });
}