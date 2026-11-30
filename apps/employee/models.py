from django.core.validators import MaxValueValidator
from django.db import models
from django.core.exceptions import ValidationError
from core.models import BaseModel, CatalogItem, User
from person.models import Person
from institution.models import AdministrativeUnit
from datetime import date


# ==============================================================================
# 1. PERFIL DE EMPLEADO (ESTRUCTURA PRINCIPAL)
# ==============================================================================

class Employee(BaseModel):
    """
    Vincula una Persona con la estructura organizacional.
    """
    person = models.OneToOneField(
        Person,
        on_delete=models.CASCADE,
        related_name='employee_profile',
        verbose_name="Persona"
    )
    area = models.ForeignKey(
        AdministrativeUnit,
        on_delete=models.PROTECT,
        related_name='employee',
        verbose_name="Área / Departamento",
        null=True, blank=True
    )
    employment_status = models.ForeignKey(
        CatalogItem,
        on_delete=models.SET_NULL,
        null=True, blank=True,
        limit_choices_to={'catalog__code': 'EMPLOYMENT_STATUS'},
        related_name='employees_by_status',
        verbose_name="Estado Laboral"
    )
    is_boss = models.BooleanField(
        default=False,
        verbose_name="Es Jefe/Director de Área"
    )
    date_joined = models.DateField(null=True, blank=True, verbose_name="Fecha de Ingreso")
    date_left = models.DateField(null=True, blank=True, verbose_name="Fecha de Salida")

    class Meta:
        verbose_name = "Empleado"
        verbose_name_plural = "Empleados"
        ordering = ['person__last_name']

    def __str__(self):
        return f"{self.person.full_name}"

    def set_status(self, status_code):
        """
        Actualiza el estado laboral del empleado buscando el codigo en el Catalogo
        """
        try:
            status = CatalogItem.objects.get(code=status_code, catalog__code='EMPLOYMENT_STATUS')
            self.employment_status = status
            self.save()
        except CatalogItem.DoesNotExist:
            # Opción: Lanzar error o manejar silenciosamente
            # Por ahora solo pasaremos, pero en producción deberíamos loguear
            pass


# ==============================================================================
# 2. DATOS INSTITUCIONALES (EXPEDIENTE)
# ==============================================================================

class InstitutionalData(BaseModel):
    """
    Datos de control interno y biométrico.
    """
    employee = models.OneToOneField(Employee, on_delete=models.CASCADE, related_name='institutional_data',
                                    verbose_name='Empleado')
    file_number = models.CharField(max_length=50, blank=True, null=True, verbose_name='Número de Expediente')
    biometric_id = models.CharField(max_length=50, blank=True, null=True, unique=True, verbose_name='ID Biométrico')
    institutional_email = models.EmailField(max_length=100, blank=True, null=True, unique=True,
                                            verbose_name='Correo Institucional')
    observations = models.TextField(blank=True, null=True, verbose_name='Observaciones')
    collective_contract = models.BooleanField(default=False, verbose_name='Es contrato colectivo')
    entry_date = models.DateField(verbose_name='Fecha de ingreso', null=True, blank=True)
    original_dependency = models.ForeignKey(AdministrativeUnit, on_delete=models.SET_NULL,
                                            related_name='institutional_data_original',
                                            verbose_name="Dependencia Original", null=True, blank=True)
    original_dependency_reason = models.TextField(blank=True, null=True, verbose_name="Motivo de Dependencia Original")
    original_budget_line = models.ForeignKey('budget.BudgetLine', on_delete=models.SET_NULL,
                                             related_name='institutional_original_employees',
                                             verbose_name="Partida Presupuestaria Original / Titular", null=True,
                                             blank=True)

    class Meta:
        verbose_name = 'Datos Institucionales'
        verbose_name_plural = 'Datos Institucionales'


# ==============================================================================
# 3. CURRICULUM VITAE (HOJA DE VIDA)
# ==============================================================================

class Curriculum(BaseModel):
    person = models.OneToOneField(
        Person,
        on_delete=models.CASCADE,
        related_name='curriculum',
        verbose_name='Persona'
    )
    pdf_file = models.FileField(
        upload_to='curriculum/pdfs/',
        blank=True, null=True,
        verbose_name='Curriculum PDF'
    )

    class Meta:
        verbose_name = 'Curriculum'
        verbose_name_plural = 'Curriculums'

    def get_total_work_years(self):
        from datetime import date
        total_days = 0
        experiences = self.work_experiences.all()
        for exp in experiences:
            start = exp.start_date
            end = date.today() if exp.is_current else (exp.end_date or date.today())
            if start:
                total_days += (end - start).days

        return round(total_days / 365.25, 1)


class AcademicTitle(BaseModel):
    curriculum = models.ForeignKey(
        Curriculum,
        on_delete=models.CASCADE,
        related_name='academic_titles'
    )
    education_level = models.ForeignKey(
        CatalogItem,
        on_delete=models.PROTECT,
        limit_choices_to={'catalog__code': 'EDUCATION_LEVELS'},
        related_name='academic_titles_by_level',
        verbose_name='Nivel de Instrucción'
    )
    title_obtained = models.CharField(max_length=200, verbose_name='Título Obtenido')
    educational_institution = models.CharField(max_length=200, verbose_name='Institución')
    senescyt_number = models.CharField(max_length=50, blank=True, null=True, verbose_name='N° SENESCYT')
    graduation_year = models.IntegerField(null=True, blank=True, verbose_name='Año de Graduación')
    is_current = models.BooleanField(default=False, verbose_name='En Curso')

    class Meta:
        verbose_name = 'Título Académico'
        verbose_name_plural = 'Títulos Académicos'


class WorkExperience(BaseModel):
    curriculum = models.ForeignKey(Curriculum, on_delete=models.CASCADE, related_name='work_experiences')
    company_name = models.CharField(max_length=200, verbose_name='Empresa')
    position = models.CharField(max_length=200, verbose_name='Cargo')
    start_date = models.DateField(verbose_name='Fecha Inicio')
    end_date = models.DateField(null=True, blank=True, verbose_name='Fecha Fin')
    is_current = models.BooleanField(default=False, verbose_name='Trabajo Actual')
    responsibilities = models.TextField(blank=True, null=True)

    class Meta:
        verbose_name = 'Experiencia Laboral'
        verbose_name_plural = 'Experiencias Laborales'


class Training(BaseModel):
    curriculum = models.ForeignKey(Curriculum, on_delete=models.CASCADE, related_name='trainings')
    training_name = models.CharField(max_length=200, verbose_name='Nombre del Curso')
    institution = models.CharField(max_length=200, verbose_name='Institución')
    hours = models.IntegerField(verbose_name='Horas')
    completion_date = models.DateField(null=True, blank=True)

    class Meta:
        verbose_name = 'Capacitación'
        verbose_name_plural = 'Capacitaciones'


# ==============================================================================
# 4. DATOS ECONÓMICOS Y NÓMINA
# ==============================================================================

class EconomicData(BaseModel):
    person = models.OneToOneField(
        Person, on_delete=models.CASCADE,
        related_name='economic_data',
        verbose_name='Persona'
    )

    class Meta:
        verbose_name = 'Datos Económicos'
        verbose_name_plural = 'Datos Económicos'


class BankAccount(BaseModel):
    economic_data = models.OneToOneField(
        EconomicData,
        on_delete=models.CASCADE,
        related_name='bank_account'
    )

    # Agregamos related_name únicos para evitar el choque
    bank = models.ForeignKey(
        CatalogItem,
        on_delete=models.PROTECT,
        limit_choices_to={'catalog__code': 'BANCO'},
        related_name='bank_accounts_as_bank',  # <--- Único
        verbose_name='Banco'
    )

    account_type = models.ForeignKey(
        CatalogItem,
        on_delete=models.PROTECT,
        limit_choices_to={'catalog__code': 'ACCOUNT_TYPES'},
        related_name='bank_accounts_as_type',  # <--- Único
        verbose_name='Tipo de Cuenta'
    )

    account_number = models.CharField(max_length=50, verbose_name='Número de Cuenta')
    holder_name = models.CharField(max_length=200, verbose_name='Titular')

    class Meta:
        verbose_name = 'Cuenta Bancaria'
        verbose_name_plural = 'Cuentas Bancarias'


class PayrollInfo(BaseModel):
    """Corresponde al modelo Mensualizacion"""
    economic_data = models.OneToOneField(EconomicData, on_delete=models.CASCADE, related_name='payroll_info')
    monthly_payment = models.BooleanField(default=False, verbose_name='Mensualiza Décimos')
    reserve_funds = models.BooleanField(default=False, verbose_name='Mensualiza Fondos Reserva')
    family_dependents = models.IntegerField(default=0, verbose_name='Hijos dependientes')
    education_dependents = models.IntegerField(default=0, verbose_name='Hijos con discapacidad')
    roles_count = models.IntegerField(default=0, verbose_name='Número de Roles')
    immediate_reserve_funds = models.BooleanField(
        default=False,
        verbose_name="Derecho a Fondos de Reserva Inmediato",
        help_text="Marcar si el empleado certifica continuidad en el sector público (no requiere esperar 1 año)"
    )

    def sync_dependents_counts(self, reference_date: date = None):
        ref = reference_date or date.today()
        active_deps = list(self.dependents.filter(is_active=True))
        if active_deps:
            self.education_dependents = sum(1 for d in active_deps if d.has_disability)
            self.family_dependents = sum(
                1 for d in active_deps if not d.has_disability and d.is_eligible_at(ref)
            )
            self.save(update_fields=['family_dependents', 'education_dependents'])

    def clean(self):
        if self.family_dependents < 0 or self.family_dependents > 20:
            raise ValidationError({'family_dependents': 'Debe estar entre 0 y 20'})

    class Meta:
        verbose_name = 'Información de Nómina'
        verbose_name_plural = 'Información de Nómina'


class FamilyDependent(BaseModel):
    """Registro individual de cargas familiares (hijos) para validación de edad en Subsidio Familiar."""
    payroll_info = models.ForeignKey(
        PayrollInfo,
        on_delete=models.CASCADE,
        related_name='dependents',
        verbose_name='Información de Nómina'
    )
    full_name = models.CharField(
        max_length=150,
        blank=True,
        null=True,
        verbose_name='Nombres del Hijo/a'
    )
    birth_date = models.DateField(
        blank=True,
        null=True,
        verbose_name='Fecha de Nacimiento'
    )
    has_disability = models.BooleanField(
        default=False,
        verbose_name='Tiene Discapacidad'
    )
    is_active = models.BooleanField(
        default=True,
        verbose_name='Activo'
    )

    class Meta:
        verbose_name = 'Carga Familiar (Hijo/a)'
        verbose_name_plural = 'Cargas Familiares (Hijos)'
        ordering = ['birth_date', 'id']

    def clean(self):
        if not self.has_disability and not self.birth_date:
            raise ValidationError({
                'birth_date': 'La fecha de nacimiento es obligatoria cuando el hijo no tiene discapacidad.'
            })
        if self.birth_date and self.birth_date > date.today():
            raise ValidationError({
                'birth_date': 'La fecha de nacimiento no puede ser futura.'
            })

    def is_eligible_at(self, reference_date: date) -> bool:
        """Evalúa si la carga aplica para subsidio familiar en la fecha del rol."""
        if not self.is_active:
            return False
        if self.has_disability:
            return True
        if not self.birth_date:
            return False

        # Cumple 18 años en el aniversario N° 18: elegible mientras tenga < 18 años
        age = (
                reference_date.year - self.birth_date.year
                - ((reference_date.month, reference_date.day) < (self.birth_date.month, self.birth_date.day))
        )
        return age < 18

    def __str__(self):
        return f"{self.full_name or 'Hijo/a'} ({'Discapacidad' if self.has_disability else self.birth_date})"


class EmployeeProfileVisibility(BaseModel):
    """
    Guarda las preferencias de visibilidad de los tabs del perfil (wizard)
    para un usuario (empleado) específico. Si no existe un registro para
    un usuario y tab, se asume False.
    """
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name='profile_tab_visibilities'
    )
    tab_id = models.CharField(max_length=50, verbose_name='ID de la pestaña')
    is_visible = models.BooleanField(default=False, verbose_name='Es visible')

    class Meta:
        unique_together = ('user', 'tab_id')
        verbose_name = 'Visibilidad de Pestaña de Perfil'
        verbose_name_plural = 'Visibilidades de Pestañas de Perfil'

    def __str__(self):
        return f"{self.user.username} - {self.tab_id}: {'Visible' if self.is_visible else 'Oculto'}"


class TeleworkActivity(BaseModel):
    class Status(models.TextChoices):
        PENDING = 'PENDING', 'Pendiente'
        IN_PROGRESS = 'IN_PROGRESS', 'En Progreso'
        COMPLETED = 'COMPLETED', 'Completado'

    employee = models.ForeignKey(Employee, on_delete=models.CASCADE, related_name='telework_activities')
    title = models.CharField(max_length=200, verbose_name="Título de la Actividad")
    detail = models.TextField(verbose_name="Detalle/Descripción")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    percentage = models.PositiveIntegerField(default=0, validators=[MaxValueValidator(100)])
    evidence = models.FileField(
        upload_to='documents/telework_activities/generated/%Y/%m/',
        verbose_name='Documento PDF generado',
        blank=True,
        null=True, )

    class Meta:
        verbose_name = "Actividad de Teletrabajo"
        verbose_name_plural = "Actividades de Teletrabajo"
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.title} - {self.employee}"
