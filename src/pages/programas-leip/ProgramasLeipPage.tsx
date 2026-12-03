import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { usePermissions } from '@/hooks/usePermissions';
import { Database } from '@/types/database';
import { toast } from 'sonner';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Plus,
  Edit,
  Trash2,
  Clock,
  Users,
  BookOpen,
  Calendar,
  FileSpreadsheet,
  ChevronRight,
  ChevronDown,
  MapPin,
  GraduationCap,
} from 'lucide-react';
import ManageTeachersModal from '@/components/ManageTeachersModal';
import CalendarioAcademicoModal from '@/components/CalendarioAcademicoModal';
import { downloadConcentradoExcel, ConcentradoRow } from '@/utils/concentradoExcel';

type Program = Database['public']['Tables']['programs']['Row'];
type ProgramInsert = Database['public']['Tables']['programs']['Insert'];

interface ProgramWithRelations extends Program {
  coordinador?: { id: string; name: string } | null;
  sede?: { id: string; name: string } | null;
  maestros_count: number;
  materias_count: number;
  horarios_count: number;
}

interface Sede {
  id: string;
  name: string;
}

interface Teacher {
  id: string;
  name: string;
}

interface FormData {
  name: string;
  type: 'LIC' | 'LEIP' | 'MAE';
  coordinator_id: string;
  sede_id: string;
}

// ── Semestres nones / pares ──────────────────────────────────────────────────
// El tipo se deduce de la FECHA DE INICIO del ciclo escolar activo
// (agosto–enero → nones, febrero–julio → pares), no del nombre del ciclo,
// porque los nombres ("2027-1", "Ciclo escolar 26-2") no son consistentes.
type SemesterType = 'nones' | 'pares';

const SEMESTER_DIGITS: Record<SemesterType, string[]> = {
  nones: ['1', '3', '5', '7'],
  pares: ['2', '4', '6', '8'],
};

// Revisa el primer dígito del nombre del grupo (ej. "301" → 3, "2A" → 2)
const matchesSemesterType = (groupName: string, type: SemesterType): boolean => {
  const firstDigit = groupName?.trim().match(/\d/)?.[0];
  return SEMESTER_DIGITS[type].includes(firstDigit || '');
};

// start_date viene como 'YYYY-MM-DD'
const semesterTypeFromStartDate = (startDate: string): SemesterType => {
  const month = Number(startDate.split('-')[1]);
  return month >= 8 || month === 1 ? 'nones' : 'pares';
};

// ── Detección de LEIP ────────────────────────────────────────────────────────
// LEIP (Licenciatura en Educación e Innovación Pedagógica) vive en su propia
// vista (/programas-leip). En la base está guardada como tipo 'LIC', así que
// se detecta por nombre además del tipo. "Intervención Educativa" NO es LEIP.
const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const esProgramaLeip = (p: { type: string; name: string }): boolean =>
  p.type === 'LEIP' || /innovacion.*pedagog/.test(normalizar(p.name || ''));

export default function ProgramasPage() {
  const { allowedPrograms, isAdmin, loading: permissionsLoading } = usePermissions();
  const [programs, setPrograms] = useState<ProgramWithRelations[]>([]);
  const [sedes, setSedes] = useState<Sede[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [editingProgram, setEditingProgram] = useState<ProgramWithRelations | null>(null);
  const [deletingProgram, setDeletingProgram] = useState<ProgramWithRelations | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isManageTeachersModalOpen, setIsManageTeachersModalOpen] = useState(false);
  const [managingProgram, setManagingProgram] = useState<ProgramWithRelations | null>(null);
  const [isCalendarioModalOpen, setIsCalendarioModalOpen] = useState(false);
  const [calendarioProgram, setCalendarioProgram] = useState<ProgramWithRelations | null>(null);
  const [downloadingConcentrado, setDownloadingConcentrado] = useState(false);
  // 'all' = todos los docentes; cualquier otro valor = id del docente
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('all');

  // Grupos (licenciaturas con varias sedes) que están desplegados
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());

  const [formData, setFormData] = useState<FormData>({
    name: '',
    type: 'LIC',
    coordinator_id: '',
    sede_id: '',
  });

  const [errors, setErrors] = useState<Partial<Record<keyof FormData, string>>>({});

  useEffect(() => {
    if (!permissionsLoading) loadData();
  }, [permissionsLoading, allowedPrograms, isAdmin]);

  const loadData = async () => {
    setLoading(true);
    try {
      await Promise.all([loadPrograms(), loadSedes(), loadTeachers()]);
    } catch (error) {
      console.error('Error loading data:', error);
      toast.error('Error al cargar los datos');
    } finally {
      setLoading(false);
    }
  };

  const loadPrograms = async () => {
    try {
      let programsQuery = supabase
        .from('programs')
        .select(`
          *,
          coordinador:coordinator_id (id, name),
          sede:sede_id (id, name)
        `)
        .order('name');

      if (!isAdmin && allowedPrograms.length > 0) {
        programsQuery = programsQuery.in('id', allowedPrograms);
      }

      const { data: rawPrograms, error: programsError } = await programsQuery;
      if (programsError) throw programsError;

      // LEIP se administra en su propia vista
      const programsData = (rawPrograms || []).filter((p) => !esProgramaLeip(p));

      const programsWithCounts = await Promise.all(
        programsData.map(async (program) => {
          const { count: maestrosCount } = await supabase
            .from('teacher_program')
            .select('*', { count: 'exact', head: true })
            .eq('program_id', program.id);

          const { count: materiasCount } = await supabase
            .from('subjects')
            .select('*', { count: 'exact', head: true })
            .eq('program_id', program.id);

          const { data: subjectsIds } = await supabase
            .from('subjects')
            .select('id')
            .eq('program_id', program.id);

          let horariosCount = 0;
          if (subjectsIds && subjectsIds.length > 0) {
            const { count } = await supabase
              .from('schedule')
              .select('*', { count: 'exact', head: true })
              .in('subject_id', subjectsIds.map(s => s.id));
            horariosCount = count || 0;
          }

          return {
            ...program,
            maestros_count: maestrosCount || 0,
            materias_count: materiasCount || 0,
            horarios_count: horariosCount,
          };
        })
      );

      setPrograms(programsWithCounts);
    } catch (error) {
      console.error('Error loading programs:', error);
      throw error;
    }
  };

  const loadSedes = async () => {
    try {
      const { data, error } = await supabase.from('sedes').select('*').order('name');
      if (error) throw error;
      setSedes(data || []);
    } catch (error) {
      console.error('Error loading sedes:', error);
      throw error;
    }
  };

  const loadTeachers = async () => {
    try {
      const { data, error } = await supabase.from('teachers').select('*').order('name');
      if (error) throw error;
      setTeachers(data || []);
    } catch (error) {
      console.error('Error loading teachers:', error);
      throw error;
    }
  };

  // ── Agrupación por licenciatura (mismo nombre + tipo) ─────────────────────
  const groupedPrograms = useMemo(() => {
    const map = new Map<string, ProgramWithRelations[]>();
    programs.forEach((p) => {
      const key = `${p.type}-${p.name.trim().toLowerCase()}`;
      map.set(key, [...(map.get(key) || []), p]);
    });
    return Array.from(map.entries()).map(([key, items]) => ({
      key,
      name: items[0].name,
      type: items[0].type,
      items: [...items].sort((a, b) =>
        (a.sede?.name || '').localeCompare(b.sede?.name || '', 'es')
      ),
    }));
  }, [programs]);

  const toggleGroup = (key: string) =>
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // ── Descarga del Concentrado General en Excel ─────────────────────────────
  // Filtra por: (a) docente elegido (o todos) y (b) semestres nones/pares
  // según el ciclo escolar activo.
  const handleDownloadConcentrado = async () => {
    try {
      setDownloadingConcentrado(true);
      type DayKey = 'Lunes' | 'Martes' | 'Miércoles' | 'Jueves' | 'Viernes' | 'Sábado';
      const teacherFilter = selectedTeacherId !== 'all' ? selectedTeacherId : null;

      // 1. Programas visibles
      let programsQuery = supabase
        .from('programs')
        .select('id, name, sede:sede_id(name)')
        .order('name');
      if (!isAdmin && allowedPrograms.length > 0) {
        programsQuery = programsQuery.in('id', allowedPrograms);
      }
      const { data: allPrograms, error: programsError } = await programsQuery;
      if (programsError) throw programsError;

      const progMap = new Map<string, { name: string; sede: string }>();
      (allPrograms || [])
        .filter((p: any) => !esProgramaLeip(p))
        .forEach((p: any) => {
        const sede = Array.isArray(p.sede) ? p.sede[0] : p.sede;
        progMap.set(p.id, { name: p.name, sede: sede?.name || '' });
      });

      const allProgramIds = Array.from(progMap.keys());
      if (allProgramIds.length === 0) {
        toast.error('No hay programas disponibles');
        return;
      }

      // 2. Docentes registrados en esos programas
      const { data: teacherPrograms, error: tpError } = await supabase
        .from('teacher_program')
        .select(`
          program_id,
          teacher:teachers(
            id, name,
            category:categories(category)
          )
        `)
        .in('program_id', allProgramIds);
      if (tpError) throw tpError;

      interface TeacherEntry {
        name: string;
        contractType: string;
        programIds: Set<string>;
      }
      const teacherMap = new Map<string, TeacherEntry>();

      (teacherPrograms || []).forEach((tp: any) => {
        const t = Array.isArray(tp.teacher) ? tp.teacher[0] : tp.teacher;
        if (!t) return;
        const cat = t.category
          ? (Array.isArray(t.category) ? t.category[0] : t.category)
          : null;
        const catStr = (cat?.category || '').toUpperCase();
        const contractType = catStr.includes('BASE') ? 'BASE'
          : catStr.includes('INVITADO') ? 'INVITADO'
          : catStr || 'N/D';

        if (!teacherMap.has(t.id)) {
          teacherMap.set(t.id, { name: t.name, contractType, programIds: new Set() });
        }
        teacherMap.get(t.id)!.programIds.add(tp.program_id);
      });

      // Si se eligió un docente que no pertenece a los programas visibles
      if (teacherFilter && !teacherMap.has(teacherFilter)) {
        toast.error('El docente seleccionado no pertenece a tus programas');
        return;
      }

      // 3. Materias de esos programas
      const { data: allSubjects } = await supabase
        .from('subjects')
        .select('id, program_id')
        .in('program_id', allProgramIds);

      const subjectProgMap = new Map<string, string>();
      (allSubjects || []).forEach(s => subjectProgMap.set(s.id, s.program_id));
      const allSubjectIds = (allSubjects || []).map(s => s.id);

      // 4. Ciclos escolares activos → tipo de semestre de CADA ciclo (por fecha de inicio)
      const { data: activeCycles, error: cyclesError } = await supabase
        .from('school_cycles')
        .select('id, name, start_date')
        .eq('is_active', true);
      if (cyclesError) throw cyclesError;

      if (!activeCycles || activeCycles.length === 0) {
        toast.error('No hay ciclos escolares activos');
        return;
      }

      const cycleTypeMap = new Map<string, SemesterType>();
      activeCycles.forEach(c =>
        cycleTypeMap.set(c.id, semesterTypeFromStartDate(c.start_date))
      );
      const activeCycleIds = activeCycles.map(c => c.id);

      // 5. Horarios del ciclo activo (y del docente, si se eligió uno)
      interface RowData {
        teacherName: string;
        contractType: string;
        programName: string;
        sede: string;
        subjectName: string;
        groupName: string;
        daySchedules: Partial<Record<DayKey, { start: number; end: number }>>;
      }

      const scheduleRows = new Map<string, Map<string, RowData>>();

      if (allSubjectIds.length > 0) {
        let schedulesQuery = supabase
          .from('schedule')
          .select(`
            day, start_hour, end_hour, school_cycle_id,
            teacher:teachers(id, name),
            subject:subjects(id, name),
            group:groups(id, name)
          `)
          .in('subject_id', allSubjectIds)
          .in('school_cycle_id', activeCycleIds);

        // El filtro por docente debe ir ANTES de los .order()
        if (teacherFilter) {
          schedulesQuery = schedulesQuery.eq('teacher_id', teacherFilter);
        }

        const { data: schedules, error: schedError } = await schedulesQuery
          .order('teacher_id')
          .order('subject_id')
          .order('day');
        if (schedError) throw schedError;

        (schedules || []).forEach((s: any) => {
          const teacher = Array.isArray(s.teacher) ? s.teacher[0] : s.teacher;
          const subject = Array.isArray(s.subject) ? s.subject[0] : s.subject;
          const group   = Array.isArray(s.group)   ? s.group[0]   : s.group;
          if (!teacher || !subject || !group) return;

          // ── FILTRO: nones o pares según el ciclo al que pertenece el horario ──
          const semType = cycleTypeMap.get(s.school_cycle_id);
          if (!semType || !matchesSemesterType(group.name, semType)) return;

          const programId = subjectProgMap.get(subject.id) || '';
          const prog = progMap.get(programId);
          if (!prog) return;

          const contractType = teacherMap.get(teacher.id)?.contractType || 'N/D';
          const rowKey = `${programId}-${subject.id}-${group.id}`;

          if (!scheduleRows.has(teacher.id)) {
            scheduleRows.set(teacher.id, new Map());
          }
          const tRows = scheduleRows.get(teacher.id)!;
          if (!tRows.has(rowKey)) {
            tRows.set(rowKey, {
              teacherName: teacher.name,
              contractType,
              programName: prog.name,
              sede: prog.sede,
              subjectName: subject.name,
              groupName: group.name,
              daySchedules: {},
            });
          }
          tRows.get(rowKey)!.daySchedules[s.day as DayKey] = {
            start: s.start_hour,
            end: s.end_hour,
          };
        });
      }

      // 6. Construir filas — solo docentes con horario en el ciclo activo
      const rows: ConcentradoRow[] = [];

      const sortedTeachers = Array.from(teacherMap.entries())
        .filter(([tId]) => !teacherFilter || tId === teacherFilter)
        .sort((a, b) => a[1].name.localeCompare(b[1].name, 'es'));

      sortedTeachers.forEach(([tId]) => {
        const tRows = scheduleRows.get(tId);

        // Sin horarios en el ciclo activo (o de otro tipo de semestre) → se omite
        if (!tRows || tRows.size === 0) return;

        const rowsArr = Array.from(tRows.values())
          .sort((a, b) => a.programName.localeCompare(b.programName, 'es'));

        const hoursOf = (r: RowData) =>
          Object.values(r.daySchedules)
            .reduce((a, d) => a + (d ? d.end - d.start : 0), 0);

        const totalHours = rowsArr.reduce((acc, r) => acc + hoursOf(r), 0);

        rowsArr.forEach((r, idx) => {
          rows.push({
            teacherName: idx === 0 ? r.teacherName : '',
            programName: r.programName,
            contractType: idx === 0 ? r.contractType : '',
            sede: r.sede,
            subjectName: r.subjectName,
            groupName: r.groupName,
            daySchedules: r.daySchedules,
            hoursPerSubject: hoursOf(r),
            totalHoursTeacher: idx === 0 ? totalHours : undefined,
          });
        });
      });

      if (rows.length === 0) {
        toast.error('No hay horarios para el docente y ciclo seleccionados');
        return;
      }

      // Nombre del archivo: docente (si aplica) + ciclo(s) + tipo de semestre
      const teacherPart = teacherFilter
        ? ` - ${teacherMap.get(teacherFilter)!.name}`
        : '';
      const cycleNames = activeCycles.map(c => c.name).join(' + ');
      const types = Array.from(new Set(cycleTypeMap.values())).join(' y ');

      downloadConcentradoExcel(
        rows,
        `Concentrado${teacherPart} - ${cycleNames} (semestres ${types})`
      );
      toast.success('Concentrado descargado correctamente');
    } catch (error: any) {
      console.error('Error generating concentrado:', error);
      toast.error('Error al generar el concentrado');
    } finally {
      setDownloadingConcentrado(false);
    }
  };

  const openCreateModal = () => {
    setEditingProgram(null);
    setFormData({ name: '', type: 'LIC', coordinator_id: '', sede_id: '' });
    setErrors({});
    setIsModalOpen(true);
  };

  // Agrega una nueva sede a una licenciatura existente (prellena nombre y tipo)
  const openAddSedeModal = (name: string, type: string) => {
    setEditingProgram(null);
    setFormData({
      name,
      type: type as 'LIC' | 'LEIP' | 'MAE',
      coordinator_id: '',
      sede_id: '',
    });
    setErrors({});
    setIsModalOpen(true);
  };

  const openEditModal = (program: ProgramWithRelations) => {
    setEditingProgram(program);
    setFormData({
      name: program.name,
      type: program.type as 'LIC' | 'LEIP' | 'MAE',
      coordinator_id: program.coordinator_id || '',
      sede_id: program.sede_id || '',
    });
    setErrors({});
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingProgram(null);
    setFormData({ name: '', type: 'LIC', coordinator_id: '', sede_id: '' });
    setErrors({});
  };

  const validateForm = (): boolean => {
    const newErrors: Partial<Record<keyof FormData, string>> = {};
    if (!formData.name.trim()) newErrors.name = 'El nombre es requerido';
    if (!formData.type) newErrors.type = 'El tipo es requerido';
    if (!formData.sede_id) newErrors.sede_id = 'La sede es requerida';
    if (!formData.coordinator_id) newErrors.coordinator_id = 'El coordinador es requerido';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateForm()) {
      toast.error('Por favor corrija los errores en el formulario');
      return;
    }
    setSubmitting(true);
    try {
      const programData: ProgramInsert = {
        name: formData.name.trim(),
        type: esProgramaLeip({ type: formData.type, name: formData.name })
          ? 'LEIP'
          : formData.type,
        coordinator_id: formData.coordinator_id || null,
        sede_id: formData.sede_id || null,
      };
      if (editingProgram) {
        const { error } = await supabase.from('programs').update(programData).eq('id', editingProgram.id);
        if (error) throw error;
        toast.success('Programa actualizado exitosamente');
      } else {
        const { error } = await supabase.from('programs').insert([programData]);
        if (error) throw error;
        toast.success('Programa creado exitosamente');
      }
      closeModal();
      await loadPrograms();
    } catch (error: any) {
      console.error('Error saving program:', error);
      toast.error(error.message || 'Error al guardar el programa');
    } finally {
      setSubmitting(false);
    }
  };

  const openDeleteDialog = (program: ProgramWithRelations) => {
    setDeletingProgram(program);
    setIsDeleteDialogOpen(true);
  };

  const closeDeleteDialog = () => {
    setIsDeleteDialogOpen(false);
    setDeletingProgram(null);
  };

  const handleDelete = async () => {
    if (!deletingProgram) return;
    try {
      const { count: materiasCount } = await supabase
        .from('subjects').select('*', { count: 'exact', head: true }).eq('program_id', deletingProgram.id);
      if (materiasCount && materiasCount > 0) {
        toast.error('No se puede eliminar el programa porque tiene materias asociadas');
        closeDeleteDialog(); return;
      }
      const { count: maestrosCount } = await supabase
        .from('teacher_program').select('*', { count: 'exact', head: true }).eq('program_id', deletingProgram.id);
      if (maestrosCount && maestrosCount > 0) {
        toast.error('No se puede eliminar el programa porque tiene maestros asignados');
        closeDeleteDialog(); return;
      }
      const { error } = await supabase.from('programs').delete().eq('id', deletingProgram.id);
      if (error) throw error;
      toast.success('Programa eliminado exitosamente');
      closeDeleteDialog();
      await loadPrograms();
    } catch (error: any) {
      console.error('Error deleting program:', error);
      toast.error(error.message || 'Error al eliminar el programa');
    }
  };

  const handleTypeChange = (value: string) => {
    setFormData({ ...formData, type: value as 'LIC' | 'LEIP' | 'MAE' });
  };

  const openManageTeachersModal = (program: ProgramWithRelations) => {
    setManagingProgram(program);
    setIsManageTeachersModalOpen(true);
  };

  const closeManageTeachersModal = () => {
    setIsManageTeachersModalOpen(false);
    setManagingProgram(null);
  };

  const handleTeachersUpdate = async () => {
    await loadPrograms();
  };

  const openCalendarioModal = (program: ProgramWithRelations) => {
    setCalendarioProgram(program);
    setIsCalendarioModalOpen(true);
  };

  const closeCalendarioModal = () => {
    setIsCalendarioModalOpen(false);
    setCalendarioProgram(null);
  };

  const getTipoBadgeColor = (type: string) => {
    switch (type) {
      case 'LIC': return 'bg-blue-100 text-blue-800';
      case 'LEIP': return 'bg-green-100 text-green-800';
      case 'MAE': return 'bg-purple-100 text-purple-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  // ── Botones de acciones de un programa (sede) ─────────────────────────────
  const renderActions = (program: ProgramWithRelations) => (
    <div className="flex justify-end gap-2">
      <Link to={`/programas/${program.id}/horarios`}>
        <Button variant="outline" size="sm" className="gap-1">
          <Clock className="w-4 h-4" />
          Horarios
        </Button>
      </Link>
      <Button
        variant="outline"
        size="sm"
        onClick={() => openCalendarioModal(program)}
        className="gap-1 text-green-600 hover:text-green-700 hover:bg-green-50"
        title="Generar calendario académico"
      >
        <Calendar className="w-4 h-4" />
        Calendario
      </Button>
      {isAdmin && (
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openEditModal(program)}
            className="gap-1"
          >
            <Edit className="w-4 h-4" />
            Editar
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => openDeleteDialog(program)}
            className="gap-1 text-red-600 hover:text-red-700 hover:bg-red-50"
          >
            <Trash2 className="w-4 h-4" />
            Eliminar
          </Button>
        </>
      )}
    </div>
  );

  // ── Fila de un programa (normal o como sub-fila de una sede) ──────────────
  const renderProgramRow = (program: ProgramWithRelations, isChild = false) => (
    <TableRow key={program.id} className={isChild ? 'bg-gray-50/60 dark:bg-slate-900/40' : ''}>
      <TableCell className="font-medium">
        {isChild ? (
          <span className="pl-8 inline-flex items-center gap-2 text-gray-600 dark:text-slate-300">
            <MapPin className="w-4 h-4" />
            {program.sede?.name || 'Sin sede'}
          </span>
        ) : (
          program.name
        )}
      </TableCell>
      <TableCell>
        {!isChild && (
          <span className={`px-2 py-1 rounded-full text-xs font-semibold ${getTipoBadgeColor(program.type)}`}>
            {program.type}
          </span>
        )}
      </TableCell>
      <TableCell>{isChild ? '' : program.sede ? program.sede.name : '-'}</TableCell>
      <TableCell>{program.coordinador ? program.coordinador.name : '-'}</TableCell>
      <TableCell className="text-center">
        <button
          onClick={() => openManageTeachersModal(program)}
          className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-green-100 text-green-800 text-sm font-semibold hover:bg-green-200 hover:scale-110 transition-all cursor-pointer"
          title="Gestionar maestros"
        >
          {program.maestros_count}
        </button>
      </TableCell>
      <TableCell className="text-center">
        <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-blue-100 text-blue-800 text-sm font-semibold">
          {program.materias_count}
        </span>
      </TableCell>
      <TableCell className="text-center">
        <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-purple-100 text-purple-800 text-sm font-semibold">
          {program.horarios_count}
        </span>
      </TableCell>
      <TableCell className="text-right">{renderActions(program)}</TableCell>
    </TableRow>
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-slate-100">Programas Académicos</h1>
          <p className="text-gray-600 dark:text-slate-400 mt-1">
            Gestión de licenciaturas y maestrías (LEIP tiene su propia vista)
          </p>
        </div>
        <div className="flex gap-2">
          {/* ── Acceso a la vista de LEIP ── */}
          <Link to="/programas-leip">
            <Button
              variant="outline"
              className="gap-2 border-green-600 text-green-700 hover:bg-green-50"
            >
              <GraduationCap className="w-4 h-4" />
              Programas LEIP
            </Button>
          </Link>

          {/* ── Selector de docente para el Concentrado ── */}
          <Select value={selectedTeacherId} onValueChange={setSelectedTeacherId}>
            <SelectTrigger className="w-[220px]">
              <SelectValue placeholder="Docente" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos los docentes</SelectItem>
              {teachers.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* ── Botón Concentrado General Excel ── */}
          <Button
            variant="outline"
            onClick={handleDownloadConcentrado}
            disabled={downloadingConcentrado}
            className="gap-2 border-emerald-600 text-emerald-700 hover:bg-emerald-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            {downloadingConcentrado ? 'Generando...' : 'Concentrado General'}
          </Button>
          {isAdmin && (
            <Button onClick={openCreateModal} className="gap-2">
              <Plus className="w-4 h-4" />
              Nuevo Programa
            </Button>
          )}
        </div>
      </div>

      <Card className="dark:bg-slate-800 dark:border-slate-700">
        <CardHeader>
          <CardTitle>Lista de Programas</CardTitle>
          <CardDescription>
            {groupedPrograms.length} programa{groupedPrograms.length !== 1 ? 's' : ''} · {programs.length} sede{programs.length !== 1 ? 's' : ''}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Sede</TableHead>
                  <TableHead>Coordinador</TableHead>
                  <TableHead className="text-center">
                    <Users className="w-4 h-4 inline mr-1" />
                    Maestros
                  </TableHead>
                  <TableHead className="text-center">
                    <BookOpen className="w-4 h-4 inline mr-1" />
                    Materias
                  </TableHead>
                  <TableHead className="text-center">
                    <Clock className="w-4 h-4 inline mr-1" />
                    Horarios
                  </TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {groupedPrograms.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center text-gray-500 py-8">
                      No hay programas registrados
                    </TableCell>
                  </TableRow>
                ) : (
                  groupedPrograms.map((group) => {
                    // Una sola sede → fila normal, como antes
                    if (group.items.length === 1) return renderProgramRow(group.items[0]);

                    const expanded = expandedGroups.has(group.key);
                    const sum = (field: 'maestros_count' | 'materias_count' | 'horarios_count') =>
                      group.items.reduce((acc, p) => acc + (p[field] || 0), 0);

                    return (
                      <Fragment key={group.key}>
                        <TableRow
                          className="cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-700/40"
                          onClick={() => toggleGroup(group.key)}
                        >
                          <TableCell className="font-medium">
                            <span className="inline-flex items-center gap-2">
                              {expanded
                                ? <ChevronDown className="w-4 h-4" />
                                : <ChevronRight className="w-4 h-4" />}
                              {group.name}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className={`px-2 py-1 rounded-full text-xs font-semibold ${getTipoBadgeColor(group.type)}`}>
                              {group.type}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className="px-2 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                              {group.items.length} sedes
                            </span>
                          </TableCell>
                          <TableCell className="text-gray-400">Varios</TableCell>
                          <TableCell className="text-center">{sum('maestros_count')}</TableCell>
                          <TableCell className="text-center">{sum('materias_count')}</TableCell>
                          <TableCell className="text-center">{sum('horarios_count')}</TableCell>
                          <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                            <div className="flex justify-end gap-2">
                              {isAdmin && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="gap-1"
                                  onClick={() => openAddSedeModal(group.name, group.type)}
                                >
                                  <Plus className="w-4 h-4" />
                                  Sede
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => toggleGroup(group.key)}
                              >
                                {expanded ? 'Ocultar sedes' : 'Ver sedes'}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                        {expanded && group.items.map((p) => renderProgramRow(p, true))}
                      </Fragment>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* Modal de Creación/Edición */}
      <Dialog open={isModalOpen} onOpenChange={closeModal}>
        <DialogContent className="sm:max-w-[500px]">
          <form onSubmit={handleSubmit}>
            <DialogHeader>
              <DialogTitle>{editingProgram ? 'Editar Programa' : 'Nuevo Programa'}</DialogTitle>
              <DialogDescription>
                {editingProgram
                  ? 'Modifica los datos del programa académico'
                  : 'Completa los datos para crear un nuevo programa académico'}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="name">Nombre del Programa <span className="text-red-500">*</span></Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  placeholder="Ej: Pedagogía, Administración Educativa"
                  className={errors.name ? 'border-red-500' : ''}
                />
                {errors.name && <p className="text-sm text-red-500">{errors.name}</p>}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="type">Tipo <span className="text-red-500">*</span></Label>
                <Select value={formData.type} onValueChange={handleTypeChange}>
                  <SelectTrigger className={errors.type ? 'border-red-500' : ''}>
                    <SelectValue placeholder="Selecciona el tipo" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LIC">Licenciatura (LIC)</SelectItem>
                    <SelectItem value="MAE">Maestría (MAE)</SelectItem>
                  </SelectContent>
                </Select>
                {errors.type && <p className="text-sm text-red-500">{errors.type}</p>}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="sede">Sede <span className="text-red-500">*</span></Label>
                <Select value={formData.sede_id} onValueChange={(value) => setFormData({ ...formData, sede_id: value })}>
                  <SelectTrigger className={errors.sede_id ? 'border-red-500' : ''}>
                    <SelectValue placeholder="Selecciona la sede" />
                  </SelectTrigger>
                  <SelectContent>
                    {sedes.map((sede) => (
                      <SelectItem key={sede.id} value={sede.id}>{sede.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.sede_id && <p className="text-sm text-red-500">{errors.sede_id}</p>}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="coordinator">Coordinador <span className="text-red-500">*</span></Label>
                <Select value={formData.coordinator_id} onValueChange={(value) => setFormData({ ...formData, coordinator_id: value })}>
                  <SelectTrigger className={errors.coordinator_id ? 'border-red-500' : ''}>
                    <SelectValue placeholder="Selecciona el coordinador" />
                  </SelectTrigger>
                  <SelectContent>
                    {teachers.map((teacher) => (
                      <SelectItem key={teacher.id} value={teacher.id}>{teacher.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.coordinator_id && <p className="text-sm text-red-500">{errors.coordinator_id}</p>}
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeModal} disabled={submitting}>Cancelar</Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Guardando...' : editingProgram ? 'Actualizar' : 'Crear Programa'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal de Gestión de Maestros */}
      {managingProgram && (
        <ManageTeachersModal
          isOpen={isManageTeachersModalOpen}
          onClose={closeManageTeachersModal}
          programId={managingProgram.id}
          programName={managingProgram.name}
          onUpdate={handleTeachersUpdate}
        />
      )}

      {/* Modal de Generación de Calendario Académico */}
      {calendarioProgram && (
        <CalendarioAcademicoModal
          isOpen={isCalendarioModalOpen}
          onClose={closeCalendarioModal}
          programId={calendarioProgram.id}
          programName={calendarioProgram.name}
        />
      )}

      {/* Diálogo de Confirmación de Eliminación */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={closeDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Estás seguro?</AlertDialogTitle>
            <AlertDialogDescription>
              Esta acción no se puede deshacer. Se eliminará permanentemente el programa{' '}
              <strong>{deletingProgram?.name}</strong>
              {deletingProgram?.sede ? <> (sede {deletingProgram.sede.name})</> : null}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700">
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}