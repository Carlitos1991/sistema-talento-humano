document.addEventListener('DOMContentLoaded', () => {
    const printBtn = document.querySelector('[data-action="print-report"]');
    if (printBtn) {
        printBtn.addEventListener('click', () => window.print());
    }
});