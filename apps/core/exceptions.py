class DomainError(Exception):
    """Excepción base para infracciones de reglas de negocio en SIGETH."""

    def __init__(self, message: str, code: str | None = None):
        self.message = message
        self.code = code
        super().__init__(message)