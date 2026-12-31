"""
Módulo de Modelos para la Estructura Organizacional e Institucional (SIGETH).
Define los niveles jerárquicos, las unidades administrativas (árbol organizacional),
los entregables por dependencia y el organigrama oficial institucional.
"""

from django.db import models
from core.models import BaseModel
from django.db.models import Q


# ==============================================================================
# 1. NIVELES JERÁRQUICOS ORGANIZACIONALES
# ==============================================================================
class OrganizationalLevel(BaseModel):
    """
    Define los estratos o rangos jerárquicos de la institución (ej. Nivel 1: Alcaldía,
    Nivel 2: Direcciones Generales, Nivel 3: Jefaturas de Departamento, etc.).
    """
    name = models.CharField(
        max_length=100,
        unique=True,
        verbose_name="Nombre del Nivel",
        error_messages={'unique': 'Ya existe un nivel jerárquico con este nombre.'}
    )
    level_order = models.PositiveIntegerField(
        db_index=True,
        verbose_name="Orden Jerárquico",
        help_text="1 para el nivel superior (ej. Alcaldía), números mayores para dependencias subordinadas."
    )

    class Meta:
        verbose_name = "Nivel Organizacional"
        verbose_name_plural = "Niveles Organizacionales"
        ordering = ['level_order']
        indexes = [
            models.Index(fields=['level_order', 'is_active'], name='idx_orglevel_order_active'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['level_order'],
                condition=Q(is_active=True),
                name='uq_orglevel_active_order',
            ),
        ]

    def __str__(self):
        return f"{self.name} (Nivel {self.level_order})"


# ==============================================================================
# 2. UNIDADES ADMINISTRATIVAS (ÁRBOL JERÁRQUICO)
# ==============================================================================
class AdministrativeUnit(BaseModel):
    """
    Representa una dependencia, departamento o dirección dentro de la institución.
    Implementa una estructura de árbol (self-referencing ForeignKey) y garantiza
    la regla de negocio de jefatura única e inmediata por funcionario.
    """
    level = models.ForeignKey(
        OrganizationalLevel,
        on_delete=models.PROTECT,
        related_name="units",
        verbose_name="Nivel Jerárquico"
    )
    parent = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='children',
        verbose_name="Pertenece a (Unidad Padre)"
    )
    boss = models.ForeignKey(
        'employee.Employee',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='managed_units',
        verbose_name="Jefe Inmediato / Responsable"
    )

    name = models.CharField(
        max_length=150,
        db_index=True,
        verbose_name="Nombre de la Unidad"
    )
    ruc = models.CharField(
        max_length=13,
        blank=True,
        null=True,
        verbose_name="RUC (Opcional)"
    )
    code = models.CharField(
        max_length=50,
        blank=True,
        null=True,
        db_index=True,
        verbose_name="Código Interno / Partida Presupuestaria"
    )
    address = models.CharField(
        max_length=255,
        blank=True,
        null=True,
        verbose_name="Ubicación Física"
    )
    phone = models.CharField(
        max_length=20,
        blank=True,
        null=True,
        verbose_name="Teléfono / Extensión"
    )
    is_main_unit = models.BooleanField(
        default=False,
        verbose_name="Es Dependencia Principal",
        help_text="Define si esta unidad actúa como cabecera/padre de planificación de cronogramas y reportes."
    )
    is_human_resources = models.BooleanField(
        default=False,
        verbose_name="Es Unidad de Talento Humano",
        help_text="Define si esta unidad administrativa corresponde a Talento Humano para asignación de préstamos de archivo."
    )

    def get_descendant_ids(self, include_self=True):
        """Devuelve los IDs de las unidades descendientes activas."""
        ids = {self.pk} if include_self and self.pk else set()
        frontier = [self.pk] if self.pk else []
        visited = set(frontier)

        while frontier:
            child_ids = list(
                type(self).objects.filter(
                    parent_id__in=frontier,
                    is_active=True,
                ).values_list('id', flat=True)
            )
            new_ids = [cid for cid in child_ids if cid not in visited]
            if not new_ids:
                break
            visited.update(new_ids)
            ids.update(new_ids)
            frontier = new_ids

        return list(ids)

    def get_scheduling_root_unit(self):
        """
        Asciende en el árbol jerárquico hasta encontrar la unidad padre
        más cercanos que tenga marcado 'is_main_unit=True'.
        Si ninguna está marcada, asciende hasta la unidad raíz (parent=None).
        """
        current = self
        while current:
            if current.is_main_unit:
                return current
            if not current.parent:
                return current
            current = current.parent
        return self

    class Meta:
        verbose_name = "Unidad Administrativa"
        verbose_name_plural = "Unidades Administrativas"
        ordering = ['code', 'name']
        indexes = [
            models.Index(fields=['parent', 'is_active'], name='idx_unit_parent_active'),
            models.Index(fields=['boss', 'is_active'], name='idx_unit_boss_active'),
            models.Index(fields=['code', 'is_active'], name='idx_unit_code_active'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['code'],
                condition=Q(is_active=True) & Q(code__isnull=False) & ~Q(code=''),
                name='uq_unit_active_code',
            ),
        ]

    def __str__(self):
        return f"{self.name} ({self.level.name})"

    def get_full_path(self):
        """
        Retorna la ruta jerárquica completa de la unidad (ej. Alcaldía > DTH > Nómina).
        Evita recursión infinita protegiendo contra posibles ciclos en el árbol.
        """
        path = [self.name]
        current = self.parent
        visited = {self.pk}

        while current is not None and current.pk not in visited:
            visited.add(current.pk)
            path.append(current.name)
            if current is None:
                break
            current = current.parent

        return " > ".join(reversed(path))


# ==============================================================================
# 3. ENTREGABLES DE LA UNIDAD ADMINISTRATIVA
# ==============================================================================
class Deliverable(BaseModel):
    """
    Productos, informes o entregables normativos requeridos periódicamente
    a la unidad administrativa para auditoría o evaluación de desempeño.
    """
    unit = models.ForeignKey(
        AdministrativeUnit,
        on_delete=models.PROTECT,
        related_name='deliverables',
        verbose_name="Unidad Administrativa"
    )
    name = models.CharField(
        max_length=255,
        verbose_name="Nombre del Entregable"
    )
    description = models.TextField(
        blank=True,
        null=True,
        verbose_name="Descripción / Especificaciones Requeridas"
    )

    class Meta:
        verbose_name = "Entregable"
        verbose_name_plural = "Entregables"
        ordering = ['name']
        indexes = [
            models.Index(fields=['unit', 'is_active'], name='idx_deliverable_unit_active'),
        ]

    def __str__(self):
        return f"{self.name} - {self.unit.name}"


# ==============================================================================
# 4. ORGANIGRAMA INSTITUCIONAL GRÁFICO
# ==============================================================================
class InstitutionOrganigram(BaseModel):
    """
    Conserva la versión gráfica oficial aprobada del organigrama institucional
    para visualización con visor Zoom y descarga en alta resolución.
    """
    image = models.ImageField(
        upload_to='institution/organigram/',
        verbose_name="Imagen del Organigrama"
    )
    uploaded_at = models.DateTimeField(
        auto_now=True,
        verbose_name="Fecha de Actualización"
    )
    updated_by = models.ForeignKey(
        'core.User',
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name='updated_organigrams',
        verbose_name="Subido por"
    )

    class Meta:
        verbose_name = "Organigrama Posicional"
        verbose_name_plural = "Organigramas"
        ordering = ['-uploaded_at']
        indexes = [
            models.Index(fields=['is_active', '-uploaded_at'], name='idx_organigram_active_date'),
        ]

    def __str__(self):
        return f"Organigrama - {self.uploaded_at.strftime('%d/%m/%Y')}"
