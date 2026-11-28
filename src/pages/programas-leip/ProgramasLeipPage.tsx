// En la nueva estructura LEIP esta página administra periodos, y el coordinador y los docentes de cada sede
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import {
  Catalogo, LeipAsesorZona, LeipPeriodo, formatoFecha, mensajeError,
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Edit, Trash2, Clock } from 'lucide-react';

const FORM_VACIO = { nombre: '', fecha_inicio: '', fecha_fin: '' };

type Rol = 'docente' | 'coordinador';
const rolDe = (a: LeipAsesorZona): Rol =>
  ((a as LeipAsesorZona & { rol?: string }).rol as Rol) || 'docente';
const MAX_DOCENTES_POR_SEDE = 2;

export default function ProgramasLeipPage() {
  const [periodos, setPeriodos] = useState<LeipPeriodo[]>([]);
  const [periodoId, setPeriodoId] = useState('');
  const [asesores, setAsesores] = useState<LeipAsesorZona[]>([]);
  const [sedes, setSedes] = useState<Catalogo[]>([]);
  const [teachers, setTeachers] = useState<Catalogo[]>([]);
  const [nuevoTeacher, setNuevoTeacher] = useState('');
  const [nuevaSede, setNuevaSede] = useState('');
  const [nuevoRol, setNuevoRol] = useState<Rol>('docente');
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState<LeipPeriodo | null>(null);
  const [form, setForm] = useState(FORM_VACIO);
  const [ocupado, setOcupado] = useState(false);
  const solicitud = useRef(0);

  const cargarPeriodos = async () => {
    const { data, error } = await supabase
      .from('leip_periodos').select('*').order('fecha_inicio', { ascending: false });
    if (error) {
      toast.error(mensajeError(error, 'Error al cargar periodos'));
      return;
    }
    const lista = (data || []) as LeipPeriodo[];
    setPeriodos(lista);
    setPeriodoId(actual =>
      lista.some(p => p.id === actual)
        ? actual
        : (lista.find(p => p.activo) || lista[0])?.id || '',
    );
  };

  const cargarAsesores = async (id: string) => {
    const turno = ++solicitud.current;
    setAsesores([]);
    if (!id) return;
    const { data, error } = await supabase
      .from('leip_asesor_periodo_zona')
      .select('*, teacher:teachers(id, name)')
      .eq('periodo_id', id);
    if (turno !== solicitud.current) return; // se cambió de periodo
    if (error) toast.error(mensajeError(error, 'Error al cargar asesores'));
    else setAsesores((data || []) as unknown as LeipAsesorZona[]);
  };

  useEffect(() => {
    cargarPeriodos();
    (async () => {
      const [s, t] = await Promise.all([
        supabase.from('sedes').select('id, name').order('name'),
        supabase.from('teachers').select('id, name').order('name'),
      ]);
      if (s.error || t.error) toast.error('Error al cargar sedes o docentes');
      setSedes((s.data || []) as Catalogo[]);
      setTeachers((t.data || []) as Catalogo[]);
    })();
  }, []);

  useEffect(() => { cargarAsesores(periodoId); }, [periodoId]);

  const abrir = (p?: LeipPeriodo) => {
    setEditando(p || null);
    setForm(p ? { nombre: p.nombre, fecha_inicio: p.fecha_inicio, fecha_fin: p.fecha_fin } : FORM_VACIO);
    setAbierto(true);
  };

  const guardarPeriodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nombre.trim() || !form.fecha_inicio || !form.fecha_fin) {
      toast.error('Completa todos los campos');
      return;
    }
    if (form.fecha_inicio >= form.fecha_fin) {
      toast.error('La fecha final debe ser posterior al inicio');
      return;
    }
    setOcupado(true);
    const datos = { ...form, nombre: form.nombre.trim() };
    // Al insertar, un trigger copia los asesores activos del periodo con inicio más reciente
    const { error } = editando
      ? await supabase.from('leip_periodos').update(datos).eq('id', editando.id)
      : await supabase.from('leip_periodos').insert(datos);
    setOcupado(false);
    if (error) {
      toast.error(mensajeError(error, 'Error al guardar el periodo'));
      return;
    }
    toast.success('Periodo guardado');
    setAbierto(false);
    await cargarPeriodos();
  };

  // Primero activa el elegido y después desactiva los demás. No es una sola transacción.
  const activar = async (id: string) => {
    setOcupado(true);
    let { error } = await supabase.from('leip_periodos').update({ activo: true }).eq('id', id);
    if (!error) {
      ({ error } = await supabase.from('leip_periodos').update({ activo: false }).neq('id', id));
    }
    setOcupado(false);
    if (error) toast.error(mensajeError(error, 'No se pudo cambiar el periodo activo. Revisa la lista.'));
    else toast.success('Periodo activo actualizado');
    await cargarPeriodos();
  };

  const eliminarPeriodo = async (p: LeipPeriodo) => {
    // El borrado es en cascada: no permitir si hay asignaciones
    const { count, error: errorConteo } = await supabase
      .from('leip_asignaciones')
      .select('id', { count: 'exact', head: true })
      .eq('periodo_id', p.id);
    if (errorConteo || count === null) {
      toast.error('No se pudo comprobar las asignaciones. No se eliminó.');
      return;
    }
    if (count > 0) {
      toast.error('No se puede eliminar: el periodo tiene asignaciones');
      return;
    }
    if (!window.confirm(`¿Eliminar ${p.nombre}? También se quitarán sus asesores por zona.`)) return;
    const { error } = await supabase.from('leip_periodos').delete().eq('id', p.id);
    if (error) toast.error(mensajeError(error, 'Error al eliminar'));
    else await cargarPeriodos();
  };

  const agregarAsesor = async () => {
    if (!periodoId || !nuevoTeacher || !nuevaSede) return;
    const activosSede = asesores.filter(a => a.sede_id === nuevaSede && a.activo);
    if (nuevoRol === 'coordinador' && activosSede.some(a => rolDe(a) === 'coordinador')) {
      toast.error('Esa sede ya tiene un coordinador activo');
      return;
    }
    if (nuevoRol === 'docente'
      && activosSede.filter(a => rolDe(a) === 'docente').length >= MAX_DOCENTES_POR_SEDE) {
      toast.error(`Cada sede tiene máximo ${MAX_DOCENTES_POR_SEDE} docentes activos`);
      return;
    }
    setOcupado(true);
    const { error } = await supabase.from('leip_asesor_periodo_zona').insert({
      periodo_id: periodoId, teacher_id: nuevoTeacher, sede_id: nuevaSede, activo: true,
      rol: nuevoRol,
    });
    setOcupado(false);
    if (error) {
      toast.error(mensajeError(error, 'Error al agregar asesor'));
      return;
    }
    setNuevoTeacher('');
    await cargarAsesores(periodoId);
  };

  const cambiarAsesor = async (id: string, cambios: { activo?: boolean; sede_id?: string; rol?: Rol }) => {
    const { error } = await supabase.from('leip_asesor_periodo_zona').update(cambios).eq('id', id);
    if (error) toast.error(mensajeError(error, 'Error al actualizar asesor'));
    await cargarAsesores(periodoId);
  };

  // Una persona solo puede estar en una sede por periodo
  const disponibles = teachers.filter(t => !asesores.some(a => a.teacher_id === t.id));
  const nombreSede = (id: string | null) => sedes.find(s => s.id === id)?.name || '';
  const ordenados = [...asesores].sort((a, b) =>
    nombreSede(a.sede_id).localeCompare(nombreSede(b.sede_id), 'es') ||
    (rolDe(a) === rolDe(b) ? 0 : rolDe(a) === 'coordinador' ? -1 : 1) ||
    (a.teacher?.name || '').localeCompare(b.teacher?.name || '', 'es'));

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-slate-100">LEIP</h1>
          <p className="text-gray-600 dark:text-slate-400 mt-1">Periodos y asesores por zona</p>
        </div>
        <Button onClick={() => abrir()} className="gap-2">
          <Plus className="w-4 h-4" /> Nuevo Periodo
        </Button>
      </div>

      <Card>
        <CardHeader><CardTitle>Periodos</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nombre</TableHead>
                <TableHead>Inicio</TableHead>
                <TableHead>Fin</TableHead>
                <TableHead>Estado</TableHead>
                <TableHead className="text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {periodos.map(p => (
                <TableRow key={p.id}>
                  <TableCell className="font-medium">{p.nombre}</TableCell>
                  <TableCell>{formatoFecha(p.fecha_inicio)}</TableCell>
                  <TableCell>{formatoFecha(p.fecha_fin)}</TableCell>
                  <TableCell>
                    {p.activo ? 'Activo' : (
                      <Button variant="outline" size="sm" disabled={ocupado} onClick={() => activar(p.id)}>
                        Activar
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Link to={`/leip-horarios?periodo=${p.id}`}>
                        <Button variant="outline" size="sm" className="gap-1">
                          <Clock className="w-4 h-4" /> Asignaciones
                        </Button>
                      </Link>
                      <Button variant="outline" size="sm" onClick={() => abrir(p)} title="Editar">
                        <Edit className="w-4 h-4" />
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => eliminarPeriodo(p)} title="Eliminar">
                        <Trash2 className="w-4 h-4 text-red-600" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Coordinador y docentes por sede</CardTitle>
          <CardDescription>
            Cada sede tiene un coordinador responsable y hasta 2 docentes. Una persona solo puede estar en una sede por periodo.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <Select value={periodoId} onValueChange={setPeriodoId}>
              <SelectTrigger className="w-56"><SelectValue placeholder="Periodo" /></SelectTrigger>
              <SelectContent>
                {periodos.map(p => <SelectItem key={p.id} value={p.id}>{p.nombre}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={nuevoTeacher} onValueChange={setNuevoTeacher}>
              <SelectTrigger className="w-72"><SelectValue placeholder="Docente" /></SelectTrigger>
              <SelectContent>
                {disponibles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={nuevaSede} onValueChange={setNuevaSede}>
              <SelectTrigger className="w-56"><SelectValue placeholder="Sede" /></SelectTrigger>
              <SelectContent>
                {sedes.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={nuevoRol} onValueChange={v => setNuevoRol(v as Rol)}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="docente">Docente</SelectItem>
                <SelectItem value="coordinador">Coordinador</SelectItem>
              </SelectContent>
            </Select>
            <Button onClick={agregarAsesor} disabled={ocupado || !periodoId || !nuevoTeacher || !nuevaSede}>
              Agregar
            </Button>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Persona</TableHead>
                <TableHead>Sede</TableHead>
                <TableHead>Rol</TableHead>
                <TableHead className="text-right">Estado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ordenados.map(a => (
                <TableRow key={a.id}>
                  <TableCell>{a.teacher?.name || 'Sin docente'}</TableCell>
                  <TableCell>
                    <Select value={a.sede_id || ''} onValueChange={v => cambiarAsesor(a.id, { sede_id: v })}>
                      <SelectTrigger className="w-56"><SelectValue placeholder="Sin sede" /></SelectTrigger>
                      <SelectContent>
                        {sedes.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select value={rolDe(a)} onValueChange={v => cambiarAsesor(a.id, { rol: v as Rol })}>
                      <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="docente">Docente</SelectItem>
                        <SelectItem value="coordinador">Coordinador</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="sm"
                      onClick={() => cambiarAsesor(a.id, { activo: !a.activo })}>
                      {a.activo ? 'Desactivar' : 'Reactivar'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <form onSubmit={guardarPeriodo} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editando ? 'Editar periodo' : 'Nuevo periodo'}</DialogTitle>
              <DialogDescription>
                Al crear un periodo se copian los asesores activos del más reciente.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="nombre">Nombre</Label>
              <Input id="nombre" value={form.nombre}
                onChange={e => setForm({ ...form, nombre: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="inicio">Inicio</Label>
                <Input id="inicio" type="date" value={form.fecha_inicio}
                  onChange={e => setForm({ ...form, fecha_inicio: e.target.value })} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="fin">Fin</Label>
                <Input id="fin" type="date" value={form.fecha_fin}
                  onChange={e => setForm({ ...form, fecha_fin: e.target.value })} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAbierto(false)}>Cancelar</Button>
              <Button type="submit" disabled={ocupado}>Guardar</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}