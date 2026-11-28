import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import {
  Catalogo, LeipAsesorZona, LeipAsignacion, LeipGrupo, LeipMateria, LeipPeriodo, mensajeError,
} from '@/lib/leip';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Edit, Trash2, ArrowLeft, Search, X, ChevronsUpDown, Check } from 'lucide-react';

const NINGUNO = 'none';
const rolDe = (a: LeipAsesorZona) =>
  (a as LeipAsesorZona & { rol?: string }).rol || 'docente';
const HORAS = Array.from({ length: 15 }, (_, i) => i + 7); // 7 a 21
const FORM_VACIO = {
  materia_id: '', grupo_id: '', teacher_id: NINGUNO,
  hora_inicio: NINGUNO, hora_fin: NINGUNO, confirmada: false,
};

// Quita acentos y mayúsculas para que "jose" encuentre "José"
const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ── Selector con búsqueda escrita ────────────────────────────────────────────
interface BuscableProps {
  value: string;
  onChange: (id: string) => void;
  opciones: Catalogo[];
  placeholder: string;
  className?: string;
  disabled?: boolean;
}

function Buscable({ value, onChange, opciones, placeholder, className = '', disabled }: BuscableProps) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const cerrar = (e: MouseEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [abierto]);

  const terminos = normalizar(texto.trim()).split(/\s+/).filter(Boolean);
  const filtradas = opciones.filter(o => {
    const n = normalizar(o.name);
    return terminos.every(t => n.includes(t));
  });

  const elegir = (id: string) => {
    onChange(id);
    setAbierto(false);
    setTexto('');
  };

  const seleccionada = opciones.find(o => o.id === value);

  return (
    <div ref={raiz} className={`relative ${className}`}>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => setAbierto(a => !a)}
        className="w-full justify-between font-normal"
      >
        <span className={`truncate ${seleccionada ? '' : 'text-gray-500'}`}>
          {seleccionada?.name || placeholder}
        </span>
        <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
      </Button>

      {abierto && (
        <div className="absolute z-50 mt-1 w-full min-w-[16rem] rounded-md border bg-white dark:bg-slate-800 dark:border-slate-700 shadow-lg">
          <div className="p-2 border-b dark:border-slate-700">
            <Input
              autoFocus
              value={texto}
              onChange={e => setTexto(e.target.value)}
              placeholder="Escribe para buscar..."
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault(); // evita enviar el formulario
                  if (filtradas[0]) elegir(filtradas[0].id);
                }
              }}
            />
          </div>
          <div className="max-h-60 overflow-y-auto py-1">
            {filtradas.length === 0 ? (
              <p className="px-3 py-2 text-sm text-gray-500">Sin resultados</p>
            ) : (
              filtradas.map(o => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => elegir(o.id)}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-100 dark:hover:bg-slate-700"
                >
                  <Check className={`h-4 w-4 shrink-0 ${o.id === value ? 'opacity-100' : 'opacity-0'}`} />
                  <span>{o.name}</span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function LeipHorariosPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();

  const [periodos, setPeriodos] = useState<LeipPeriodo[]>([]);
  const [sedes, setSedes] = useState<Catalogo[]>([]);
  const [materias, setMaterias] = useState<LeipMateria[]>([]);
  const [grupos, setGrupos] = useState<LeipGrupo[]>([]);
  const [docentes, setDocentes] = useState<Catalogo[]>([]);
  const [periodoId, setPeriodoId] = useState('');
  const [sedeId, setSedeId] = useState('');
  const [asignaciones, setAsignaciones] = useState<LeipAsignacion[]>([]);
  const [asesores, setAsesores] = useState<LeipAsesorZona[]>([]);
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState<LeipAsignacion | null>(null);
  const [eliminando, setEliminando] = useState<LeipAsignacion | null>(null);
  const [form, setForm] = useState(FORM_VACIO);
  const [guardando, setGuardando] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const solicitud = useRef(0);

  // Catálogos
  useEffect(() => {
    (async () => {
      const [p, s, m, g, d] = await Promise.all([
        supabase.from('leip_periodos').select('*').order('fecha_inicio', { ascending: false }),
        supabase.from('sedes').select('id, name').order('name'),
        supabase.from('leip_materias').select('*').order('orden'),
        supabase.from('leip_grupos_catalogo').select('*').order('orden'),
        supabase.from('teachers').select('id, name').order('name'),
      ]);
      const error = p.error || s.error || m.error || g.error || d.error;
      if (error) {
        toast.error(mensajeError(error, 'Error al cargar catálogos'));
        return;
      }
      const lista = (p.data || []) as LeipPeriodo[];
      setPeriodos(lista);
      setSedes((s.data || []) as Catalogo[]);
      setMaterias((m.data || []) as LeipMateria[]);
      setGrupos((g.data || []) as LeipGrupo[]);
      setDocentes((d.data || []) as Catalogo[]);
      const pedido = lista.find(x => x.id === params.get('periodo'));
      setPeriodoId((pedido || lista.find(x => x.activo) || lista[0])?.id || '');
    })();
  }, []);

  const cargar = async () => {
    const turno = ++solicitud.current;
    setAsignaciones([]);
    setAsesores([]);
    if (!periodoId || !sedeId) {
      setCargando(false);
      return;
    }
    setCargando(true);
    const [a, z] = await Promise.all([
      supabase
        .from('leip_asignaciones')
        .select(`*,
          materia:leip_materias(id, nombre, modulo_numero, orden),
          grupo:leip_grupos_catalogo(id, letra, orden),
          teacher:teachers(id, name)`)
        .eq('periodo_id', periodoId)
        .eq('sede_id', sedeId),
      supabase
        .from('leip_asesor_periodo_zona')
        .select('*, teacher:teachers(id, name)')
        .eq('periodo_id', periodoId)
        .eq('sede_id', sedeId)
        .eq('activo', true),
    ]);
    if (turno !== solicitud.current) return; // cambió el filtro
    const error = a.error || z.error;
    if (error) toast.error(mensajeError(error, 'Error al cargar asignaciones'));
    else {
      setAsignaciones((a.data || []) as unknown as LeipAsignacion[]);
      setAsesores((z.data || []) as unknown as LeipAsesorZona[]);
    }
    setCargando(false);
  };

  useEffect(() => { cargar(); }, [periodoId, sedeId]);

  // Al cambiar de sede o periodo se limpia la búsqueda de la tabla
  useEffect(() => { setBusqueda(''); }, [periodoId, sedeId]);

  const abrir = (a?: LeipAsignacion) => {
    setEditando(a || null);
    setForm(a ? {
      materia_id: a.materia_id || '',
      grupo_id: a.grupo_id || '',
      teacher_id: a.teacher_id || NINGUNO,
      hora_inicio: a.hora_inicio?.toString() || NINGUNO,
      hora_fin: a.hora_fin?.toString() || NINGUNO,
      confirmada: !!a.confirmada,
    } : FORM_VACIO);
    setAbierto(true);
  };

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const teacherId = form.teacher_id === NINGUNO ? null : form.teacher_id;
    const inicio = form.hora_inicio === NINGUNO ? null : Number(form.hora_inicio);
    const fin = form.hora_fin === NINGUNO ? null : Number(form.hora_fin);

    if (!periodoId || !sedeId || !form.materia_id || !form.grupo_id) {
      toast.error('Selecciona materia y grupo');
      return;
    }
    if ((inicio === null) !== (fin === null)) {
      toast.error('Indica ambas horas o deja las dos sin definir');
      return;
    }
    if (inicio !== null && fin !== null && inicio >= fin) {
      toast.error('La hora de inicio debe ser menor a la de fin');
      return;
    }
    if (form.confirmada && (!teacherId || inicio === null)) {
      toast.error('Para confirmar se requiere docente y horario');
      return;
    }

    setGuardando(true);
    try {
      // Traslape del asesor en el mismo periodo y día, en cualquier sede
      if (teacherId && inicio !== null && fin !== null) {
        let consulta = supabase
          .from('leip_asignaciones')
          .select('id')
          .eq('periodo_id', periodoId)
          .eq('teacher_id', teacherId)
          .eq('dia', 'Sábado')
          .lt('hora_inicio', fin)
          .gt('hora_fin', inicio);
        if (editando) consulta = consulta.neq('id', editando.id);
        const { data, error } = await consulta;
        if (error) throw error;
        if (data && data.length > 0) {
          toast.error('El docente ya tiene una asignación LEIP en ese horario');
          return;
        }
      }

      const datos = {
        periodo_id: periodoId,
        sede_id: sedeId,
        materia_id: form.materia_id,
        grupo_id: form.grupo_id,
        teacher_id: teacherId,
        dia: 'Sábado',
        hora_inicio: inicio,
        hora_fin: fin,
        confirmada: form.confirmada,
        updated_at: new Date().toISOString(),
      };
      const { error } = editando
        ? await supabase.from('leip_asignaciones').update(datos).eq('id', editando.id)
        : await supabase.from('leip_asignaciones').insert(datos);
      if (error) {
        if (error.code === '23505') {
          toast.error('Esa materia y grupo ya están asignados en este periodo y sede');
          return;
        }
        throw error;
      }
      toast.success('Asignación guardada');
      setAbierto(false);
      await cargar();
    } catch (err) {
      toast.error(mensajeError(err, 'Error al guardar'));
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async () => {
    if (!eliminando) return;
    const { error } = await supabase.from('leip_asignaciones').delete().eq('id', eliminando.id);
    setEliminando(null);
    if (error) toast.error(mensajeError(error, 'Error al eliminar'));
    else {
      toast.success('Asignación eliminada');
      await cargar();
    }
  };

  const ordenadas = [...asignaciones].sort((a, b) =>
    (a.materia?.orden || 0) - (b.materia?.orden || 0) ||
    (a.grupo?.orden || 0) - (b.grupo?.orden || 0));

  // ── Búsqueda escrita en la tabla ──────────────────────────────────────────
  // Busca en materia, módulo, grupo, asesor, horario y estado. Todas las
  // palabras escritas deben coincidir (ej. "arte pendiente", "juan b").
  const terminosBusqueda = normalizar(busqueda.trim()).split(/\s+/).filter(Boolean);
  const visibles = terminosBusqueda.length === 0
    ? ordenadas
    : ordenadas.filter(a => {
        const texto = normalizar([
          `modulo ${a.materia?.modulo_numero ?? ''}`,
          a.materia?.nombre ?? '',
          a.grupo?.letra ?? '',
          a.teacher?.name || 'sin docente',
          a.hora_inicio !== null ? `${a.hora_inicio}:00 ${a.hora_fin}:00` : 'sin definir',
          a.confirmada ? 'confirmada' : 'pendiente',
        ].join(' '));
        return terminosBusqueda.every(t => texto.includes(t));
      });

  // Opciones de los selectores buscables
  const opcionesMateria: Catalogo[] = materias.map(m => ({
    id: m.id,
    name: `[${m.modulo_numero}] ${m.nombre}`,
  }));

  // El coordinador se muestra aparte; los docentes salen de toda la tabla de docentes
  const coordinador = asesores.find(a => rolDe(a) === 'coordinador')?.teacher?.name;
  const opcionesAsesor: Catalogo[] = [...docentes];
  // Conserva al asesor ya asignado aunque ya no esté activo en la zona
  if (editando?.teacher && !opcionesAsesor.some(t => t.id === editando.teacher_id)) {
    opcionesAsesor.push(editando.teacher);
  }
  opcionesAsesor.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  const opcionesAsesorConNinguno: Catalogo[] = [{ id: NINGUNO, name: 'Sin docente' }, ...opcionesAsesor];

  const selectorHora = (campo: 'hora_inicio' | 'hora_fin', etiqueta: string) => (
    <div className="grid gap-2">
      <Label>{etiqueta}</Label>
      <Select value={form[campo]} onValueChange={v => setForm({ ...form, [campo]: v })}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NINGUNO}>Sin definir</SelectItem>
          {HORAS.map(h => <SelectItem key={h} value={String(h)}>{h}:00</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="space-y-6 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="sm" onClick={() => navigate('/programas-leip')}>
            <ArrowLeft className="h-4 w-4 mr-2" /> Volver
          </Button>
          <h1 className="text-2xl font-bold">Asignaciones LEIP</h1>
        </div>
        <Button onClick={() => abrir()} disabled={!periodoId || !sedeId || cargando}>
          <Plus className="h-4 w-4 mr-2" /> Nueva Asignación
        </Button>
      </div>

      <Card>
        <CardContent className="py-4 flex flex-wrap gap-3">
          <Select value={periodoId} onValueChange={setPeriodoId}>
            <SelectTrigger className="w-56"><SelectValue placeholder="Periodo" /></SelectTrigger>
            <SelectContent>
              {periodos.map(p => (
                <SelectItem key={p.id} value={p.id}>{p.nombre}{p.activo ? ' (Activo)' : ''}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* Sede con búsqueda escrita */}
          <Buscable
            className="w-64"
            value={sedeId}
            onChange={setSedeId}
            opciones={sedes}
            placeholder="Selecciona la sede"
          />
          {sedeId && !cargando && (
            <p className="self-center text-sm text-gray-600 dark:text-slate-400">
              Coordinador de la sede: <strong>{coordinador || 'sin registrar'}</strong>
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>Sábados</CardTitle>
              <CardDescription>
                Materias por grupo, docente y horario
                {sedeId && !cargando && ordenadas.length > 0 && (
                  <> · {visibles.length} de {ordenadas.length}</>
                )}
              </CardDescription>
            </div>
            {sedeId && ordenadas.length > 0 && (
              <div className="relative w-full sm:w-80">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                <Input
                  value={busqueda}
                  onChange={e => setBusqueda(e.target.value)}
                  placeholder="Buscar materia, grupo, docente, estado..."
                  className="pl-9 pr-9"
                />
                {busqueda && (
                  <button
                    type="button"
                    onClick={() => setBusqueda('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                    title="Limpiar búsqueda"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {!sedeId ? (
            <p className="text-center text-gray-500 py-8">Selecciona una sede</p>
          ) : cargando ? (
            <p className="text-center text-gray-500 py-8">Cargando...</p>
          ) : ordenadas.length === 0 ? (
            <p className="text-center text-gray-500 py-8">No hay asignaciones</p>
          ) : visibles.length === 0 ? (
            <p className="text-center text-gray-500 py-8">
              Sin resultados para “{busqueda}”
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Módulo / Materia</TableHead>
                  <TableHead>Grupo</TableHead>
                  <TableHead>Docente</TableHead>
                  <TableHead>Horario</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibles.map(a => (
                  <TableRow
                    key={a.id}
                    className="cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-700/40"
                    onClick={() => abrir(a)}
                    title="Clic para editar"
                  >
                    <TableCell>[{a.materia?.modulo_numero}] {a.materia?.nombre}</TableCell>
                    <TableCell>{a.grupo?.letra}</TableCell>
                    <TableCell>{a.teacher?.name || 'Sin docente'}</TableCell>
                    <TableCell>
                      {a.hora_inicio !== null ? `${a.hora_inicio}:00 - ${a.hora_fin}:00` : 'Sin definir'}
                    </TableCell>
                    <TableCell>{a.confirmada ? 'Confirmada' : 'Pendiente'}</TableCell>
                    <TableCell className="text-right" onClick={e => e.stopPropagation()}>
                      <div className="flex justify-end gap-1">
                        <Button variant="outline" size="sm" onClick={() => abrir(a)} title="Editar">
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setEliminando(a)} title="Eliminar">
                          <Trash2 className="h-4 w-4 text-red-600" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <form onSubmit={guardar} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editando ? 'Editar asignación' : 'Nueva asignación'}</DialogTitle>
              <DialogDescription>El docente y el horario pueden quedar pendientes.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label>Materia</Label>
              <Buscable
                value={form.materia_id}
                onChange={id => setForm({ ...form, materia_id: id })}
                opciones={opcionesMateria}
                placeholder="Seleccionar"
              />
            </div>
            <div className="grid gap-2">
              <Label>Grupo</Label>
              <Select value={form.grupo_id} onValueChange={v => setForm({ ...form, grupo_id: v })}>
                <SelectTrigger><SelectValue placeholder="Seleccionar" /></SelectTrigger>
                <SelectContent>
                  {grupos.map(g => <SelectItem key={g.id} value={g.id}>{g.letra}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Docente</Label>
              <Buscable
                value={form.teacher_id}
                onChange={id => setForm({ ...form, teacher_id: id })}
                opciones={opcionesAsesorConNinguno}
                placeholder="Sin docente"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              {selectorHora('hora_inicio', 'Hora inicio')}
              {selectorHora('hora_fin', 'Hora fin')}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.confirmada}
                onChange={e => setForm({ ...form, confirmada: e.target.checked })} />
              Asignación confirmada
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>Cancelar</Button>
              <Button type="submit" disabled={guardando}>{guardando ? 'Guardando...' : 'Guardar'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!eliminando} onOpenChange={o => !o && setEliminando(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar asignación?</AlertDialogTitle>
            <AlertDialogDescription>
              {eliminando?.materia?.nombre}, grupo {eliminando?.grupo?.letra}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={eliminar} className="bg-red-600 hover:bg-red-700">
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}