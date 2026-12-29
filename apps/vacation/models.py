# --- vacation/models.py ---
import datetime
from decimal import Decimal

from django.db import models
from django.conf import settings
from django.utils.translation import gettext_lazy as _

# Importaciones de otros módulos
from employee.models import Employee
from permitrequest.models import PermitRequest
from institution.models import AdministrativeUnit

# Constantes para lógica de cálculo
WORK_DAY_HOURS = 8
FACTOR_DAY = Decimal('1.0')
FACTOR_HOUR = Decimal('0.125')  # 1/8
FACTOR_MINUTE = Decimal('0.0020833')  # 1/480 aprox,


class VacationPeriod(models.Model):
    """
    Define los periodos fiscales o anuales (ej: 2023-2024).
    """
    name = models.CharField(max_length=9, verbose_name='Nombre Periodo', unique=True)
    is_active = models.BooleanField(verbose_name='Estado Periodo', default=True)

    class Meta:
        ordering = ['-pk']
        verbose_name = 'Periodo'
        verbose_name_plural = 'Periodos'

    def __str__(self):
        return self.name


class EmployeeVacationBalance(models.Model):
    """
    Tabla pivote que maneja el saldo de vacaciones de un empleado por periodo.
    """
    employee = models.ForeignKey(Employee, verbose_name='Empleado', on_delete=models.PROTECT)
    period = models.ForeignKey(VacationPeriod, verbose_name='Periodo', on_delete=models.PROTECT)
    is_active = models.BooleanField(verbose_name='Activo', default=True)

    # Usamos DecimalField para precisión financiera/contable
    total_days = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Total Días', default=0)
    balance_days = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Saldo Días', default=0)

    # Campos adicionales para el balance
    additional_days = models.DecimalField(max_digits=5, decimal_places=2,
                                          verbose_name='Días Adicionales (Balance Anterior)', default=0)
    vacation_days = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Días de Liquidación Vacaciones',
                                        default=0)
    permit_days = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Días de Permisos con Cargo',
                                      default=0)

    # Contadores históricos
    taken_days = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Días Tomados', default=0)

    # Observaciones automáticas
    observation = models.TextField(verbose_name='Observaciones', blank=True, default='')

    created_at = models.DateTimeField(verbose_name='Fecha creación', auto_now_add=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, verbose_name='Creado por',
                                   null=True, blank=True)
    carried_over_days = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal('0.00'),
        verbose_name='Saldo Anterior Acumulado',
    )
    accrued_days = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal('0.00'),
        verbose_name='Devengado Ciclo Actual',
    )
    current_permit_days = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal('0.00'),
        verbose_name='Permisos Ciclo Actual',
    )
    last_accrual_month = models.DateField(
        null=True, blank=True,
        verbose_name='Último Mes Acreditado',
    )
    is_liquidation_eligible = models.BooleanField(
        default=False,
        verbose_name='Elegible para Liquidación',
    )

    class Meta:
        ordering = ['-pk']
        verbose_name = 'Saldo Vacacional'
        verbose_name_plural = 'Saldos Vacacionales'
        unique_together = ('employee', 'period')  # Evita duplicados empleado-periodo

    def __str__(self):
        return f'{self.employee} - {self.period}'

    @property
    def days_int(self):
        return int(self.balance_days)

    @property
    def current_available_for_permits(self):
        return max(
            (self.accrued_days or Decimal('0.00')) - (self.current_permit_days or Decimal('0.00')),
            Decimal('0.00'),
        )

    @property
    def hours_int(self):
        remainder = self.balance_days - self.days_int
        return int(remainder / FACTOR_HOUR)

    @property
    def minutes_int(self):
        current_hours_dec = (self.balance_days - self.days_int)
        hours_only = int(current_hours_dec / FACTOR_HOUR)
        remainder_hours = current_hours_dec - (hours_only * FACTOR_HOUR)
        return int(remainder_hours * 60 * 8)

    @property
    def total_with_previous_balance(self):
        """Total del periodo incluyendo el arrastre del balance anterior."""
        return (self.total_days or Decimal('0')) + (self.additional_days or Decimal('0'))


class VacationRequest(models.Model):
    """
    Solicitud específica de vacaciones.
    """

    class Status(models.TextChoices):
        PENDING = 'PENDING', _('Pendiente')
        APPROVED = 'APPROVED', _('Aprobada')
        REJECTED = 'REJECTED', _('Rechazada')
        CANCELLED = 'CANCELLED', _('Anulada')

    employee = models.ForeignKey(Employee, verbose_name='Empleado', on_delete=models.PROTECT)
    balance_used = models.ForeignKey(EmployeeVacationBalance, verbose_name='Periodo Afectado', on_delete=models.PROTECT,
                                     null=True, blank=True)

    # Relación uno a uno con Acción de Personal
    personnel_action = models.OneToOneField('personnel_actions.PersonnelAction',
                                            verbose_name='Acción de Personal',
                                            on_delete=models.PROTECT,
                                            null=True, blank=True,
                                            related_name='vacation_request')

    start_date = models.DateField(verbose_name='Fecha Desde')
    end_date = models.DateField(verbose_name='Fecha Hasta')

    # Fechas de auditoría
    date_issued = models.DateField(default=datetime.date.today, verbose_name='Fecha Emisión')

    days_quantity = models.DecimalField(max_digits=5, decimal_places=2, verbose_name='Días Solicitados')

    # Auditoría real con ForeignKey
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name='vacation_creator',
                                   verbose_name='Registrado por', on_delete=models.PROTECT, null=True)
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, related_name='vacation_approver',
                                    verbose_name='Aprobado por', on_delete=models.PROTECT, null=True, blank=True)

    code = models.CharField(max_length=50, blank=True, null=True, unique=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING, verbose_name='Estado')
    observation = models.TextField(verbose_name='Explicación/Motivo', blank=True, default="")

    class Meta:
        ordering = ['-pk']
        verbose_name = 'Solicitud de Vacación'
        verbose_name_plural = 'Solicitudes de Vacaciones'

    def __str__(self):
        return f'{self.employee} ({self.start_date})'


class VacationHistory(models.Model):
    """
    Log de auditoría de movimientos (Kárdex).
    """
    vacation_balance = models.ForeignKey(EmployeeVacationBalance, verbose_name='Saldo Afectado',
                                         on_delete=models.PROTECT)
    vacation_request = models.ForeignKey(VacationRequest, verbose_name='Solicitud Vacación', blank=True, null=True,
                                         on_delete=models.PROTECT)
    # Si integras permisos que descuentan vacaciones:
    permit_request = models.ForeignKey(PermitRequest, verbose_name='Permiso Relacionado', blank=True, null=True,
                                       on_delete=models.PROTECT)
    value_discount = models.FloatField(verbose_name='Valor Descuento', blank=True, null=True)
    proportional_discount = models.FloatField(verbose_name='Descuento Proporcional', blank=True, null=True)
    days_discount = models.FloatField(verbose_name='Dias Descuento', blank=True, null=True)
    hours_discount = models.FloatField(verbose_name='Horas Descuento', blank=True, null=True)
    minutes_discount = models.FloatField(verbose_name='Minutos Descuento', blank=True, null=True)

    observation = models.TextField(verbose_name='Observaciones', blank=True, null=True)

    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, verbose_name='Usuario', on_delete=models.PROTECT)
    created_at = models.DateTimeField(verbose_name='Fecha Registro', auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Historial Vacación'
        verbose_name_plural = 'Historiales Vacaciones'

    def __str__(self):
        return f'{self.vacation_balance} - {self.action_type}'


# Agregar a vacation/models.py

class VacationSchedulePlan(models.Model):
    class PlanStatus(models.TextChoices):
        DRAFT = 'DRAFT', _('Borrador')
        OPEN = 'OPEN', _('Abierto para Registro')
        CLOSED = 'CLOSED', _('Cerrado')
        APPROVED = 'APPROVED', _('Aprobado Oficialmente')

    # Se quita unique=True para permitir reutilizar el año si el anterior está cerrado
    year = models.PositiveIntegerField(verbose_name='Año del Cronograma')
    title = models.CharField(max_length=150, verbose_name='Título Descriptivo')
    start_submission_date = models.DateField(verbose_name='Inicio de Registro')
    end_submission_date = models.DateField(verbose_name='Fin de Registro')
    status = models.CharField(
        max_length=20,
        choices=PlanStatus.choices,
        default=PlanStatus.DRAFT,
        verbose_name='Estado'
    )
    observation = models.TextField(verbose_name='Observaciones / Directrices', blank=True, default='')

    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        verbose_name='Creado por'
    )

    class Meta:
        ordering = ['-year']
        verbose_name = 'Plan de Cronograma de Vacaciones'
        verbose_name_plural = 'Planes de Cronogramas de Vacaciones'
        # Restricción única CONDICIONAL: solo aplica si el estado NO es CLOSED
        constraints = [
            models.UniqueConstraint(
                fields=['year'],
                condition=~models.Q(status='CLOSED'),
                name='unique_active_plan_per_year'
            )
        ]

    def __str__(self):
        return f'{self.title} ({self.year})'


class VacationScheduleItem(models.Model):
    """
    Fracción de vacaciones planificada por el empleado.
    """

    class ItemStatus(models.TextChoices):
        PROPOSED = 'PROPOSED', _('Propuesto')
        REVISED = 'REVISED', _('Revisado TH')
        APPROVED = 'APPROVED', _('Aprobado')
        REJECTED = 'REJECTED', _('Rechazado')

    plan = models.ForeignKey(
        VacationSchedulePlan,
        on_delete=models.CASCADE,
        related_name='items',
        verbose_name='Plan Anual'
    )
    employee = models.ForeignKey(
        Employee,
        on_delete=models.PROTECT,
        related_name='scheduled_vacations',
        verbose_name='Empleado'
    )
    start_date = models.DateField(verbose_name='Fecha Inicio Planificada')
    end_date = models.DateField(verbose_name='Fecha Fin Planificada')
    days_quantity = models.PositiveIntegerField(verbose_name='Días Planificados')
    status = models.CharField(
        max_length=20,
        choices=ItemStatus.choices,
        default=ItemStatus.PROPOSED,
        verbose_name='Estado'
    )
    observation = models.CharField(
        max_length=255,
        blank=True,
        default='',
        verbose_name='Detalle o Justificación'
    )

    created_at = models.DateTimeField(auto_now_add=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        verbose_name='Registrado por'
    )

    class Meta:
        ordering = ['start_date']
        verbose_name = 'Programación de Vacación'
        verbose_name_plural = 'Programaciones de Vacaciones'

    def __str__(self):
        return f'{self.employee} | {self.start_date} al {self.end_date} ({self.days_quantity} días)'


class ScheduleDiscrepancyRequest(models.Model):
    class RequestType(models.TextChoices):
        WRONG_UNIT = 'WRONG_UNIT', 'No pertenece a esta dependencia'
        MISSING_EMPLOYEE = 'MISSING_EMPLOYEE', 'Falta en esta dependencia'

    class Status(models.TextChoices):
        PENDING = 'PENDING', 'Pendiente'
        RESOLVED = 'RESOLVED', 'Resuelto'
        REJECTED = 'REJECTED', 'Desestimado'

    plan = models.ForeignKey(
        'VacationSchedulePlan',
        on_delete=models.CASCADE,
        related_name='discrepancy_requests'
    )
    unit = models.ForeignKey(
        AdministrativeUnit,
        on_delete=models.CASCADE,
        related_name='schedule_discrepancies'
    )
    employee = models.ForeignKey(
        Employee,
        on_delete=models.CASCADE,
        related_name='schedule_discrepancies'
    )
    request_type = models.CharField(
        max_length=20,
        choices=RequestType.choices
    )
    observation = models.TextField(
        help_text="Motivo o mensaje descriptivo para Talento Humano"
    )
    status = models.CharField(
        max_length=15,
        choices=Status.choices,
        default=Status.PENDING
    )
    is_viewed_by_unit = models.BooleanField(
        default=False,
        verbose_name="Visto por la dependencia solicitante"
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        related_name='created_schedule_discrepancies'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'Novedad de Cronograma'
        verbose_name_plural = 'Novedades de Cronograma'
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.get_request_type_display()} - {self.employee} ({self.get_status_display()})"


class VacationNotification(models.Model):
    class NotificationType(models.TextChoices):
        EXPIRATION_WARNING = 'EXPIRATION_WARNING', _('Próximo a cumplir 2 periodos / pérdida de días')
        SCHEDULE_REMINDER = 'SCHEDULE_REMINDER', _('Recordatorio de vacación planificada')

    employee = models.ForeignKey(
        Employee,
        on_delete=models.PROTECT,
        related_name='vacation_notifications',
        verbose_name='Empleado',
    )
    balance = models.ForeignKey(
        EmployeeVacationBalance,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='notifications',
        verbose_name='Saldo Vacacional',
    )
    schedule_item = models.ForeignKey(
        VacationScheduleItem,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='notifications',
        verbose_name='Ítem de Cronograma',
    )
    notification_type = models.CharField(
        max_length=30,
        choices=NotificationType.choices,
        verbose_name='Tipo de Notificación',
    )
    days_at_risk = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        default=Decimal('0.00'),
        verbose_name='Días en Riesgo',
    )
    target_date = models.DateField(verbose_name='Fecha Objetivo / Vencimiento')
    message = models.TextField(verbose_name='Mensaje')
    is_read = models.BooleanField(default=False, verbose_name='Leída')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Notificación de Vacaciones'
        verbose_name_plural = 'Notificaciones de Vacaciones'
        constraints = [
            models.UniqueConstraint(
                fields=['employee', 'balance', 'notification_type', 'target_date'],
                condition=models.Q(balance__isnull=False),
                name='unique_balance_vacation_notification',
            ),
            models.UniqueConstraint(
                fields=['employee', 'schedule_item', 'notification_type', 'target_date'],
                condition=models.Q(schedule_item__isnull=False),
                name='unique_schedule_vacation_notification',
            ),
        ]

    def __str__(self):
        return f'{self.employee} - {self.get_notification_type_display()} ({self.target_date})'
