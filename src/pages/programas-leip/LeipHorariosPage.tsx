import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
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
  ArrowLeft,
  Calendar,
  Layers,
  TableProperties,
  FileText,
  FileDown,
} from 'lucide-react';
import { generateLeipPeriodoCalendario } from '@/utils/leipCalendario';
import { downloadTeacherSchedulePDF, TeacherScheduleRow } from '@/utils/teacherSchedulePDF';
import { generarOficioLeipDocente, generarOficiosLeipZip } from '@/utils/leipOficioPDF';

// Modelo nuevo de LEIP: una asignación = periodo + sede + módulo + grupo (+ docente y horario).
// Los grupos son letras compartidas por todas las sedes; los módulos van del I al XVI.
// LEIP es sabatino, así que el día siempre es Sábado.

const DIA = 'Sábado';
const PROGRAMA_NOMBRE = 'LICENCIATURA EN EDUCACIÓN E INNOVACIÓN PEDAGÓGICA';

interface Periodo {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  activo: boolean | null;
}
interface Sede {
  id: string;
  name: string;
}
interface Materia {
  id: string;
  nombre: string;
  modulo_numero: string;
  orden: number;
}
interface Grupo {
  id: string;
  letra: string;
  orden: number;
}
interface Asesor {
  teacher_id: string;
  sede_id: string;
  activo: boolean | null;
}
interface Asignacion {
  id: string;
  periodo_id: string;
  sede_id: string;
  materia_id: string;
  grupo_id: string;
  teacher_id: string | null;
  confirmada: boolean | null;
  dia: string;
  hora_inicio: number | null;
  hora_fin: number | null;
}
interface FormData {
  sede_id: string;
  materia_id: string;
  grupo_id: string;
  teacher_id: string;
  hora_inicio: string;
  hora_fin: string;
  confirmada: boolean;
}

const EMPTY_FORM: FormData = {
  sede_id: '',
  materia_id: '',
  grupo_id: '',
  teacher_id: 'none',
  hora_inicio: 'none',
  hora_fin: 'none',
  confirmada: false,
};

const HORAS_INICIO = Array.from({ length: 14 }, (_, i) => i + 7);
const HORAS_FIN = Array.from({ length: 14 }, (_, i) => i + 8);

const formatFecha = (fecha: string) =>
  new Date(fecha + 'T00:00:00').toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

export default function HorariosLeipPage() {
  const navigate = useNavigate();

  const [periodos, setPeriodos] = useState<Periodo[]>([]);
  const [sedes, setSedes] = useState<Sede[]>([]);
  const [materias, setMaterias] = useState<Materia[]>([]);
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [teachers, setTeachers] = useState<Record<string, string>>({});
  const [asesores, setAsesores] = useState<Asesor[]>([]);
  const [vinculados, setVinculados] = useState<string[]>([]);
  const [verTodos, setVerTodos] = useState(false);
  const [asignaciones, setAsignaciones] = useState<Asignacion[]>([]);

  const [loading, setLoading] = useState(true);
  const [periodoId, setPeriodoId] = useState('');

  const [fSede, setFSede] = useState('all');
  const [fMateria, setFMateria] = useState('all');
  const [fGrupo, setFGrupo] = useState('all');
  const [fAsesor, setFAsesor] = useState('all');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editing, setEditing] = useState<Asignacion | null>(null);
  const [form, setForm] = useState<FormData>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [generando, setGenerando] = useState(false);

  const [deleting, setDeleting] = useState<Asignacion | null>(null);

  const [isBulkOpen, setIsBulkOpen] = useState(false);
  const [bulkMateria, setBulkMateria] = useState('');
  const [bulkGrupo, setBulkGrupo] = useState('');
  const [bulkSedes, setBulkSedes] = useState<Set<string>>(new Set());

  // ── Carga de datos ──────────────────────────────────────────────────────────

  useEffect(() => {
    loadBase();
  }, []);

  useEffect(() => {
    if (periodoId) loadPeriodo(periodoId);
  }, [periodoId]);

  const loadBase = async () => {
    setLoading(true);
    try {
      const [per, sed, mat, gru, tea, vin] = await Promise.all([
        supabase.from('leip_periodos').select('*').order('fecha_inicio', { ascending: false }),
        supabase.from('sedes').select('id, name').order('name'),
        supabase.from('leip_materias').select('id, nombre, modulo_numero, orden').order('orden'),
        supabase.from('leip_grupos_catalogo').select('id, letra, orden').order('orden'),
        supabase.from('teachers').select('id, name'),
        supabase.from('teacher_leip_program').select('teacher_id'),
      ]);
      for (const r of [per, sed, mat, gru, tea, vin]) if (r.error) throw r.error;

      const { data: progs, error: progsError } = await supabase
        .from('programs')
        .select('id')
        .or('type.eq.LEIP,name.ilike.*INNOVACI*PEDAG*');
      if (progsError) throw progsError;
      const progIds = (progs || []).map((p: any) => p.id as string);
      let vinProg: { teacher_id: string }[] = [];
      if (progIds.length > 0) {
        const { data: tp, error: tpError } = await supabase
          .from('teacher_program')
          .select('teacher_id')
          .in('program_id', progIds);
        if (tpError) throw tpError;
        vinProg = tp || [];
      }

      setPeriodos(per.data || []);
      setSedes(sed.data || []);
      setMaterias(mat.data || []);
      setGrupos(gru.data || []);
      setTeachers(Object.fromEntries((tea.data || []).map((t: any) => [t.id, t.name])));
      setVinculados([
        ...new Set(
          [...(vin.data || []), ...vinProg].map((v: any) => v.teacher_id as string)
        ),
      ]);

      const lista = (per.data || []) as Periodo[];
      const activo = lista.find((p) => p.activo) || lista[0];
      if (activo) setPeriodoId(activo.id);
    } catch (error) {
      console.error('Error loading base data:', error);
      toast.error('Error al cargar los datos');
    } finally {
      setLoading(false);
    }
  };

  const loadPeriodo = async (id: string) => {
    try {
      const [ase, asi] = await Promise.all([
        supabase
          .from('leip_asesor_periodo_zona')
          .select('teacher_id, sede_id, activo')
          .eq('periodo_id', id),
        supabase.from('leip_asignaciones').select('*').eq('periodo_id', id),
      ]);
      if (ase.error) throw ase.error;
      if (asi.error) throw asi.error;
      setAsesores((ase.data || []) as Asesor[]);
      setAsignaciones((asi.data || []) as Asignacion[]);
    } catch (error) {
      console.error('Error loading periodo:', error);
      toast.error('Error al cargar las asignaciones del periodo');
    }
  };

  // ── Utilidades ──────────────────────────────────────────────────────────────

  const sedeName = (id: string) => sedes.find((s) => s.id === id)?.name || '-';
  const materiaOf = (id: string) => materias.find((m) => m.id === id);
  const grupoOf = (id: string) => grupos.find((g) => g.id === id);

  const docentesOpciones = (incluir?: string | null) => {
    const ids = new Set(verTodos ? Object.keys(teachers) : vinculados);
    if (incluir) ids.add(incluir);
    return [...ids]
      .map((id) => ({ id, name: teachers[id] || 'Sin nombre' }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  };

  const asesoresDeSede = (sedeId: string) =>
    [...new Set(asesores.filter((a) => a.sede_id === sedeId && a.activo !== false).map((a) => a.teacher_id))]
      .map((id) => teachers[id] || 'Sin nombre')
      .sort((a, b) => a.localeCompare(b, 'es'));

  const esPendiente = (id: string | null) =>
    !!id && (teachers[id] || '').trim().toLowerCase() === 'definir pendiente';

  const periodoActual = periodos.find((p) => p.id === periodoId);

  // ── Modal de asignación ─────────────────────────────────────────────────────

  const openCreate = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      sede_id: fSede !== 'all' ? fSede : '',
      materia_id: fMateria !== 'all' ? fMateria : '',
      grupo_id: fGrupo !== 'all' ? fGrupo : '',
    });
    setIsModalOpen(true);
  };

  const openEdit = (a: Asignacion) => {
    setEditing(a);
    setForm({
      sede_id: a.sede_id,
      materia_id: a.materia_id,
      grupo_id: a.grupo_id,
      teacher_id: a.teacher_id || 'none',
      hora_inicio: a.hora_inicio != null ? String(a.hora_inicio) : 'none',
      hora_fin: a.hora_fin != null ? String(a.hora_fin) : 'none',
      confirmada: !!a.confirmada,
    });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditing(null);
    setForm(EMPTY_FORM);
  };

  const validar = (): string | null => {
    if (!form.sede_id || !form.materia_id || !form.grupo_id) {
      return 'Elige sede, módulo y grupo';
    }

    const conInicio = form.hora_inicio !== 'none';
    const conFin = form.hora_fin !== 'none';
    if (conInicio !== conFin) return 'Indica la hora de inicio y la de fin, o deja ambas vacías';

    const inicio = conInicio ? Number(form.hora_inicio) : null;
    const fin = conFin ? Number(form.hora_fin) : null;
    if (inicio !== null && fin !== null && inicio >= fin) {
      return 'La hora de inicio debe ser menor a la de fin';
    }

    const repetida = asignaciones.some(
      (a) =>
        a.id !== editing?.id &&
        a.sede_id === form.sede_id &&
        a.materia_id === form.materia_id &&
        a.grupo_id === form.grupo_id
    );
    if (repetida) return 'Ya existe esa asignación para este periodo, sede, módulo y grupo';

    if (form.teacher_id !== 'none' && !esPendiente(form.teacher_id) && inicio !== null && fin !== null) {
      const choque = asignaciones.find(
        (a) =>
          a.id !== editing?.id &&
          a.teacher_id === form.teacher_id &&
          a.hora_inicio != null &&
          a.hora_fin != null &&
          inicio < a.hora_fin &&
          a.hora_inicio < fin
      );
      if (choque) {
        const mod = materiaOf(choque.materia_id)?.modulo_numero || '';
        const gru = grupoOf(choque.grupo_id)?.letra || '';
        return `El docente ya tiene ${choque.hora_inicio}:00-${choque.hora_fin}:00 en ${sedeName(choque.sede_id)} (módulo ${mod}, grupo ${gru})`;
      }
    }

    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problema = validar();
    if (problema) {
      toast.error(problema);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        periodo_id: periodoId,
        sede_id: form.sede_id,
        materia_id: form.materia_id,
        grupo_id: form.grupo_id,
        teacher_id: form.teacher_id === 'none' ? null : form.teacher_id,
        dia: DIA,
        hora_inicio: form.hora_inicio === 'none' ? null : Number(form.hora_inicio),
        hora_fin: form.hora_fin === 'none' ? null : Number(form.hora_fin),
        confirmada: form.confirmada,
      };

      const { error } = editing
        ? await supabase.from('leip_asignaciones').update(payload).eq('id', editing.id)
        : await supabase.from('leip_asignaciones').insert([payload]);

      if (error) {
        if ((error as any).code === '23505') {
          toast.error('Ya existe esa asignación para este periodo, sede, módulo y grupo');
          return;
        }
        throw error;
      }

      toast.success(editing ? 'Asignación actualizada' : 'Asignación creada');
      closeModal();
      await loadPeriodo(periodoId);
    } catch (error: any) {
      console.error('Error saving asignacion:', error);
      toast.error(error.message || 'Error al guardar la asignación');
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      const { error } = await supabase.from('leip_asignaciones').delete().eq('id', deleting.id);
      if (error) throw error;
      toast.success('Asignación eliminada');
      setDeleting(null);
      await loadPeriodo(periodoId);
    } catch (error: any) {
      console.error('Error deleting asignacion:', error);
      toast.error(error.message || 'Error al eliminar la asignación');
    }
  };

  // ── Descargas ───────────────────────────────────────────────────────────────

  const handleCalendario = async () => {
    if (!periodoId) return;
    setGenerando(true);
    try {
      await generateLeipPeriodoCalendario(periodoId);
      toast.success('Calendario académico generado');
    } catch (error: any) {
      console.error('Error generando calendario:', error);
      toast.error(error.message || 'Error al generar el calendario');
    } finally {
      setGenerando(false);
    }
  };

  const handleHorarioDocente = async (teacherId: string) => {
    const propias = asignaciones.filter(
      (a) => a.teacher_id === teacherId && a.hora_inicio != null && a.hora_fin != null
    );
    if (propias.length === 0) {
      toast.error('El docente no tiene asignaciones con horario en este periodo');
      return;
    }

    try {
      const { data } = await supabase
        .from('teachers')
        .select('category:categories(category)')
        .eq('id', teacherId)
        .maybeSingle();
      const cat: any = Array.isArray((data as any)?.category)
        ? (data as any).category[0]
        : (data as any)?.category;
      const categoria = String(cat?.category || '').toUpperCase();
      const contrato = categoria.includes('BASE')
        ? 'BASE'
        : categoria.includes('INVITADO')
        ? 'INVITADO'
        : categoria || 'N/D';

      const nombre = teachers[teacherId] || 'Sin nombre';
      const filas: TeacherScheduleRow[] = propias
        .sort(
          (a, b) =>
            (materiaOf(a.materia_id)?.orden ?? 0) - (materiaOf(b.materia_id)?.orden ?? 0) ||
            sedeName(a.sede_id).localeCompare(sedeName(b.sede_id), 'es')
        )
        .map((a) => {
          const m = materiaOf(a.materia_id);
          return {
            teacherName: nombre,
            contractType: contrato,
            programName: PROGRAMA_NOMBRE,
            sede: sedeName(a.sede_id),
            subjectName: `${m?.modulo_numero} · ${m?.nombre}`,
            groupName: grupoOf(a.grupo_id)?.letra || '',
            daySchedules: { Sábado: { start: a.hora_inicio as number, end: a.hora_fin as number } },
          };
        });

      downloadTeacherSchedulePDF(nombre, contrato, filas, periodoActual?.nombre || '');
      toast.success('Horario del docente descargado');
    } catch (error: any) {
      console.error('Error generando horario del docente:', error);
      toast.error('Error al generar el horario del docente');
    }
  };

  // Oficio LEIP por docente (PDF)
  const handleOficioDocente = async (teacherId: string) => {
    if (!periodoId) {
      toast.error('Selecciona un periodo primero');
      return;
    }
    try {
      await generarOficioLeipDocente(teacherId, periodoId);
      toast.success('Oficio descargado');
    } catch (error: any) {
      console.error('Error generando oficio LEIP:', error);
      toast.error(error.message || 'Error al generar el oficio');
    }
  };

  // ZIP con los oficios de todos los docentes del periodo
  const handleOficiosTodos = async () => {
    if (!periodoId) {
      toast.error('Selecciona un periodo primero');
      return;
    }
    setGenerando(true);
    try {
      const { total } = await generarOficiosLeipZip(periodoId);
      toast.success(`${total} oficios descargados`);
    } catch (error: any) {
      console.error('Error generando oficios (ZIP):', error);
      toast.error(error.message || 'Error al generar los oficios');
    } finally {
      setGenerando(false);
    }
  };

  // ── Crear un módulo en varias sedes de una vez ──────────────────────────────

  const openBulk = () => {
    setBulkMateria(fMateria !== 'all' ? fMateria : '');
    setBulkGrupo(fGrupo !== 'all' ? fGrupo : '');
    setBulkSedes(new Set(sedes.map((s) => s.id)));
    setIsBulkOpen(true);
  };

  const toggleBulkSede = (id: string) => {
    setBulkSedes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulk = async () => {
    if (!bulkMateria || !bulkGrupo || bulkSedes.size === 0) {
      toast.error('Elige módulo, grupo y al menos una sede');
      return;
    }

    const existentes = new Set(
      asignaciones
        .filter((a) => a.materia_id === bulkMateria && a.grupo_id === bulkGrupo)
        .map((a) => a.sede_id)
    );
    const nuevas = [...bulkSedes]
      .filter((sedeId) => !existentes.has(sedeId))
      .map((sedeId) => ({
        periodo_id: periodoId,
        sede_id: sedeId,
        materia_id: bulkMateria,
        grupo_id: bulkGrupo,
        dia: DIA,
        confirmada: false,
      }));

    if (nuevas.length === 0) {
      toast.info('Ese módulo y grupo ya existen en todas las sedes elegidas');
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await supabase.from('leip_asignaciones').insert(nuevas);
      if (error) throw error;
      const omitidas = bulkSedes.size - nuevas.length;
      toast.success(
        `${nuevas.length} asignación${nuevas.length !== 1 ? 'es' : ''} creada${nuevas.length !== 1 ? 's' : ''}` +
          (omitidas > 0 ? ` (${omitidas} ya existían)` : '')
      );
      setIsBulkOpen(false);
      await loadPeriodo(periodoId);
    } catch (error: any) {
      console.error('Error en creación masiva:', error);
      toast.error(error.message || 'Error al crear las asignaciones');
    } finally {
      setSubmitting(false);
    }
  };

  // ── Filtros y orden ─────────────────────────────────────────────────────────

  const visibles = asignaciones
    .filter(
      (a) =>
        (fSede === 'all' || a.sede_id === fSede) &&
        (fMateria === 'all' || a.materia_id === fMateria) &&
        (fGrupo === 'all' || a.grupo_id === fGrupo) &&
        (fAsesor === 'all' || a.teacher_id === fAsesor)
    )
    .sort((a, b) => {
      const ma = materiaOf(a.materia_id)?.orden ?? 0;
      const mb = materiaOf(b.materia_id)?.orden ?? 0;
      if (ma !== mb) return ma - mb;
      const ga = grupoOf(a.grupo_id)?.orden ?? 0;
      const gb = grupoOf(b.grupo_id)?.orden ?? 0;
      if (ga !== gb) return ga - gb;
      return sedeName(a.sede_id).localeCompare(sedeName(b.sede_id), 'es');
    });

  const asesoresConAsignacion = [
    ...new Set(asignaciones.map((a) => a.teacher_id).filter(Boolean) as string[]),
  ]
    .map((id) => ({ id, name: teachers[id] || 'Sin nombre' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  // ── Render ──────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
      </div>
    );
  }

  const docentesDelForm = docentesOpciones(editing?.teacher_id);
  const asesoresSedeForm = form.sede_id ? asesoresDeSede(form.sede_id) : [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="sm" onClick={() => navigate('/programas-leip')}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Volver
          </Button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-slate-100">
              Horarios LEIP
            </h1>
            <p className="text-gray-600 dark:text-slate-400">
              {periodoActual
                ? `${periodoActual.nombre}: ${formatFecha(periodoActual.fecha_inicio)} al ${formatFecha(periodoActual.fecha_fin)}`
                : 'Sin periodo seleccionado'}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={handleCalendario}
            disabled={!periodoId || generando}
            className="gap-2 text-green-700 hover:text-green-800 hover:bg-green-50"
          >
            <Calendar className="h-4 w-4" />
            {generando ? 'Generando...' : 'Calendario'}
          </Button>
          <Button
            variant="outline"
            onClick={handleOficiosTodos}
            disabled={!periodoId || generando}
            className="gap-2 text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50"
            title="Descargar un ZIP con el oficio de cada docente del periodo"
          >
            <FileDown className="h-4 w-4" />
            {generando ? 'Generando...' : 'Oficios (ZIP)'}
          </Button>
          <Button variant="outline" onClick={openBulk} disabled={!periodoId} className="gap-2">
            <Layers className="h-4 w-4" />
            Crear en varias sedes
          </Button>
          <Button onClick={openCreate} disabled={!periodoId}>
            <Plus className="h-4 w-4 mr-2" />
            Nueva asignación
          </Button>
        </div>
      </div>

      <Card className="bg-blue-50 border-blue-200">
        <CardContent className="py-4">
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex items-center gap-2">
              <Label className="text-sm font-medium text-blue-900">Periodo:</Label>
              <Select value={periodoId} onValueChange={setPeriodoId}>
                <SelectTrigger className="w-48 bg-white">
                  <SelectValue placeholder="Elige un periodo" />
                </SelectTrigger>
                <SelectContent>
                  {periodos.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.nombre} {p.activo ? '(activo)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-sm font-medium text-blue-900">Sede:</Label>
              <Select value={fSede} onValueChange={setFSede}>
                <SelectTrigger className="w-44 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todas las sedes</SelectItem>
                  {sedes.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-sm font-medium text-blue-900">Módulo:</Label>
              <Select value={fMateria} onValueChange={setFMateria}>
                <SelectTrigger className="w-44 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los módulos</SelectItem>
                  {materias.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.modulo_numero} · {m.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-sm font-medium text-blue-900">Grupo:</Label>
              <Select value={fGrupo} onValueChange={setFGrupo}>
                <SelectTrigger className="w-36 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos</SelectItem>
                  {grupos.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      Grupo {g.letra}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="text-sm font-medium text-blue-900">Docente:</Label>
              <Select value={fAsesor} onValueChange={setFAsesor}>
                <SelectTrigger className="w-52 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Todos los docentes</SelectItem>
                  {asesoresConAsignacion.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Asignaciones del periodo</CardTitle>
          <CardDescription>
            {visibles.length} de {asignaciones.length} asignación
            {asignaciones.length !== 1 ? 'es' : ''}. Todas las clases son los sábados.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {visibles.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              <Calendar className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>
                {asignaciones.length === 0
                  ? 'Este periodo aún no tiene asignaciones'
                  : 'Ninguna asignación coincide con los filtros'}
              </p>
              {asignaciones.length === 0 && (
                <p className="text-sm">
                  Usa "Crear en varias sedes" para dar de alta un módulo en todas las sedes.
                </p>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sede</TableHead>
                    <TableHead>Módulo</TableHead>
                    <TableHead className="w-24">Grupo</TableHead>
                    <TableHead>Docente</TableHead>
                    <TableHead>Asesor de la sede</TableHead>
                    <TableHead className="text-center">Sábado</TableHead>
                    <TableHead className="text-center">Estado</TableHead>
                    <TableHead className="text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibles.map((a) => {
                    const m = materiaOf(a.materia_id);
                    return (
                      <TableRow key={a.id}>
                        <TableCell className="font-medium">{sedeName(a.sede_id)}</TableCell>
                        <TableCell>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800 mr-2">
                            {m?.modulo_numero}
                          </span>
                          {m?.nombre}
                        </TableCell>
                        <TableCell>{grupoOf(a.grupo_id)?.letra || '-'}</TableCell>
                        <TableCell>
                          {a.teacher_id ? (
                            teachers[a.teacher_id] || 'Sin nombre'
                          ) : (
                            <span className="text-gray-400">Sin docente</span>
                          )}
                        </TableCell>
                        <TableCell className="text-sm text-gray-600">
                          {asesoresDeSede(a.sede_id).join(', ') || <span className="text-gray-400">-</span>}
                        </TableCell>
                        <TableCell className="text-center text-sm">
                          {a.hora_inicio != null && a.hora_fin != null ? (
                            <span className="font-semibold text-blue-600">
                              {a.hora_inicio}:00 - {a.hora_fin}:00
                            </span>
                          ) : (
                            <span className="text-gray-400">Sin horario</span>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          {a.confirmada ? (
                            <span className="text-xs font-medium text-green-700">Confirmada</span>
                          ) : (
                            <span className="text-xs text-gray-500">Pendiente</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {a.teacher_id && !esPendiente(a.teacher_id) && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleOficioDocente(a.teacher_id as string)}
                                title="Descargar oficio de asignación (PDF)"
                                className="text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                              >
                                <FileText className="h-3 w-3" />
                              </Button>
                            )}
                            {a.teacher_id && !esPendiente(a.teacher_id) && (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleHorarioDocente(a.teacher_id as string)}
                                title="Descargar horario del docente (PDF)"
                                className="text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                              >
                                <TableProperties className="h-3 w-3" />
                              </Button>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openEdit(a)}
                              title="Editar"
                            >
                              <Edit className="h-3 w-3" />
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setDeleting(a)}
                              title="Eliminar"
                              className="text-red-600 hover:text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Nueva / editar asignación */}
      <Dialog open={isModalOpen} onOpenChange={(open) => !open && closeModal()}>
        <DialogContent className="max-w-2xl">
          <form onSubmit={handleSubmit} className="space-y-5">
            <DialogHeader>
              <DialogTitle>{editing ? 'Editar asignación' : 'Nueva asignación'}</DialogTitle>
              <DialogDescription>
                {periodoActual?.nombre}. Las clases son los sábados.
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-2">
                <Label>Sede *</Label>
                <Select
                  value={form.sede_id}
                  onValueChange={(v) => setForm({ ...form, sede_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Elige la sede" />
                  </SelectTrigger>
                  <SelectContent>
                    {sedes.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Módulo *</Label>
                <Select
                  value={form.materia_id}
                  onValueChange={(v) => setForm({ ...form, materia_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Elige el módulo" />
                  </SelectTrigger>
                  <SelectContent>
                    {materias.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.modulo_numero} · {m.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Grupo *</Label>
                <Select
                  value={form.grupo_id}
                  onValueChange={(v) => setForm({ ...form, grupo_id: v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Elige el grupo" />
                  </SelectTrigger>
                  <SelectContent>
                    {grupos.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        Grupo {g.letra}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Docente</Label>
              <Select
                value={form.teacher_id}
                onValueChange={(v) => setForm({ ...form, teacher_id: v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Sin docente" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sin docente</SelectItem>
                  {docentesDelForm.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-2 text-xs text-gray-600">
                <input
                  type="checkbox"
                  checked={verTodos}
                  onChange={(e) => setVerTodos(e.target.checked)}
                  className="rounded border-gray-300"
                />
                Mostrar todos los docentes ({verTodos ? docentesDelForm.length : vinculados.length}{' '}
                {verTodos ? 'en total' : 'vinculados'})
              </label>
              {!verTodos && vinculados.length === 0 && (
                <p className="text-xs text-amber-600">
                  No hay docentes vinculados al programa. Marca "Mostrar todos los docentes" o vincúlalos
                  con el botón Gestionar Maestros.
                </p>
              )}
              {form.sede_id && (
                <p className="text-xs text-gray-500">
                  Asesor de la sede en este periodo:{' '}
                  {asesoresSedeForm.length > 0 ? asesoresSedeForm.join(', ') : 'sin registrar'}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Hora de inicio (sábado)</Label>
                <Select
                  value={form.hora_inicio}
                  onValueChange={(v) => setForm({ ...form, hora_inicio: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sin horario</SelectItem>
                    {HORAS_INICIO.map((h) => (
                      <SelectItem key={h} value={String(h)}>
                        {h}:00
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Hora de fin (sábado)</Label>
                <Select
                  value={form.hora_fin}
                  onValueChange={(v) => setForm({ ...form, hora_fin: v })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Sin horario</SelectItem>
                    {HORAS_FIN.map((h) => (
                      <SelectItem key={h} value={String(h)}>
                        {h}:00
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.confirmada}
                onChange={(e) => setForm({ ...form, confirmada: e.target.checked })}
                className="rounded border-gray-300"
              />
              Asignación confirmada
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeModal} disabled={submitting}>
                Cancelar
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear asignación'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Crear un módulo en varias sedes */}
      <Dialog open={isBulkOpen} onOpenChange={setIsBulkOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Crear en varias sedes</DialogTitle>
            <DialogDescription>
              Da de alta un módulo y grupo en las sedes que elijas. El docente y el horario se
              asignan después, sede por sede. Las que ya existen se omiten.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Módulo *</Label>
              <Select value={bulkMateria} onValueChange={setBulkMateria}>
                <SelectTrigger>
                  <SelectValue placeholder="Elige el módulo" />
                </SelectTrigger>
                <SelectContent>
                  {materias.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.modulo_numero} · {m.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Grupo *</Label>
              <Select value={bulkGrupo} onValueChange={setBulkGrupo}>
                <SelectTrigger>
                  <SelectValue placeholder="Elige el grupo" />
                </SelectTrigger>
                <SelectContent>
                  {grupos.map((g) => (
                    <SelectItem key={g.id} value={g.id}>
                      Grupo {g.letra}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Sedes ({bulkSedes.size} de {sedes.length})</Label>
              <div className="flex gap-3 text-xs">
                <button
                  type="button"
                  className="text-blue-600 hover:underline"
                  onClick={() => setBulkSedes(new Set(sedes.map((s) => s.id)))}
                >
                  Todas
                </button>
                <button
                  type="button"
                  className="text-blue-600 hover:underline"
                  onClick={() => setBulkSedes(new Set())}
                >
                  Ninguna
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 max-h-56 overflow-y-auto rounded-md border p-3">
              {sedes.map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={bulkSedes.has(s.id)}
                    onChange={() => toggleBulkSede(s.id)}
                    className="rounded border-gray-300"
                  />
                  {s.name}
                </label>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkOpen(false)} disabled={submitting}>
              Cancelar
            </Button>
            <Button onClick={handleBulk} disabled={submitting}>
              {submitting ? 'Creando...' : 'Crear asignaciones'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmar eliminación */}
      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar esta asignación?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting && (
                <span className="block bg-gray-50 p-3 rounded-md text-sm space-y-1 mt-2">
                  <span className="block">
                    <strong>Sede:</strong> {sedeName(deleting.sede_id)}
                  </span>
                  <span className="block">
                    <strong>Módulo:</strong> {materiaOf(deleting.materia_id)?.modulo_numero} ·{' '}
                    {materiaOf(deleting.materia_id)?.nombre}
                  </span>
                  <span className="block">
                    <strong>Grupo:</strong> {grupoOf(deleting.grupo_id)?.letra}
                  </span>
                </span>
              )}
              Esta acción no se puede deshacer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-red-600 hover:bg-red-700">
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
} 