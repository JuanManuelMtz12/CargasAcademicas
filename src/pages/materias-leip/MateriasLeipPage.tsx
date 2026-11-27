import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { toast } from 'sonner';
import { LeipMateria, mensajeError } from '@/lib/leip';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Plus, Edit, Trash2, Search } from 'lucide-react';

const FORM_VACIO = { modulo_numero: '', nombre: '', orden: '' };

export default function MateriasLeipPage() {
  const [materias, setMaterias] = useState<LeipMateria[]>([]);
  const [loading, setLoading] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState<LeipMateria | null>(null);
  const [eliminando, setEliminando] = useState<LeipMateria | null>(null);
  const [form, setForm] = useState(FORM_VACIO);
  const [guardando, setGuardando] = useState(false);

  const cargar = async () => {
    const { data, error } = await supabase.from('leip_materias').select('*').order('orden');
    if (error) toast.error(mensajeError(error, 'Error al cargar las materias'));
    else setMaterias((data || []) as LeipMateria[]);
    setLoading(false);
  };

  useEffect(() => { cargar(); }, []);

  const abrir = (m?: LeipMateria) => {
    setEditando(m || null);
    setForm(
      m
        ? { modulo_numero: m.modulo_numero, nombre: m.nombre, orden: String(m.orden) }
        : { ...FORM_VACIO, orden: String(Math.max(0, ...materias.map(x => x.orden)) + 1) },
    );
    setAbierto(true);
  };

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const modulo = form.modulo_numero.trim().toUpperCase();
    const nombre = form.nombre.trim();
    const orden = Number(form.orden);

    if (!modulo || !nombre || !Number.isInteger(orden) || orden < 1) {
      toast.error('Completa módulo, nombre y un orden válido');
      return;
    }
    // La base no impide números repetidos, se valida aquí
    if (materias.some(m => m.id !== editando?.id && m.modulo_numero.toUpperCase() === modulo)) {
      toast.error(`El módulo ${modulo} ya existe`);
      return;
    }

    setGuardando(true);
    const datos = { modulo_numero: modulo, nombre, orden };
    const { error } = editando
      ? await supabase.from('leip_materias').update(datos).eq('id', editando.id)
      : await supabase.from('leip_materias').insert(datos);
    setGuardando(false);

    if (error) {
      toast.error(mensajeError(error, 'Error al guardar'));
      return;
    }
    toast.success(editando ? 'Materia actualizada' : 'Materia creada');
    setAbierto(false);
    await cargar();
  };

  const eliminar = async () => {
    if (!eliminando) return;
    // La base borra en cascada las asignaciones, por eso se revisa antes
    const { count, error: errorConteo } = await supabase
      .from('leip_asignaciones')
      .select('id', { count: 'exact', head: true })
      .eq('materia_id', eliminando.id);

    if (errorConteo || count === null) {
      toast.error('No se pudo comprobar si tiene asignaciones. No se eliminó.');
    } else if (count > 0) {
      toast.error('No se puede eliminar: la materia tiene asignaciones');
    } else {
      const { error } = await supabase.from('leip_materias').delete().eq('id', eliminando.id);
      if (error) toast.error(mensajeError(error, 'Error al eliminar'));
      else {
        toast.success('Materia eliminada');
        await cargar();
      }
    }
    setEliminando(null);
  };

  const texto = busqueda.toLowerCase();
  const visibles = materias.filter(
    m => m.nombre.toLowerCase().includes(texto) || m.modulo_numero.toLowerCase().includes(texto),
  );

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-slate-100">Materias LEIP</h1>
          <p className="text-gray-600 dark:text-slate-400 mt-1">Catálogo de módulos y materias</p>
        </div>
        <Button onClick={() => abrir()} className="gap-2">
          <Plus className="w-4 h-4" /> Nueva Materia
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lista de materias</CardTitle>
          <CardDescription>{visibles.length} de {materias.length}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4" />
            <Input
              className="pl-10"
              placeholder="Buscar por módulo o nombre..."
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
            />
          </div>
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Módulo</TableHead>
                  <TableHead>Nombre</TableHead>
                  <TableHead>Orden</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibles.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={4} className="text-center text-gray-500 py-8">
                      No hay materias
                    </TableCell>
                  </TableRow>
                )}
                {visibles.map(m => (
                  <TableRow key={m.id}>
                    <TableCell className="font-medium">{m.modulo_numero}</TableCell>
                    <TableCell>{m.nombre}</TableCell>
                    <TableCell>{m.orden}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => abrir(m)} title="Editar">
                          <Edit className="w-4 h-4" />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => setEliminando(m)} title="Eliminar">
                          <Trash2 className="w-4 h-4 text-red-600" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={abierto} onOpenChange={setAbierto}>
        <DialogContent>
          <form onSubmit={guardar} className="space-y-4">
            <DialogHeader>
              <DialogTitle>{editando ? 'Editar materia' : 'Nueva materia'}</DialogTitle>
              <DialogDescription>Todos los campos son obligatorios.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="modulo">Número de módulo (romano)</Label>
              <Input id="modulo" value={form.modulo_numero}
                onChange={e => setForm({ ...form, modulo_numero: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="nombre">Nombre</Label>
              <Input id="nombre" value={form.nombre}
                onChange={e => setForm({ ...form, nombre: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="orden">Orden</Label>
              <Input id="orden" type="number" min={1} value={form.orden}
                onChange={e => setForm({ ...form, orden: e.target.value })} />
            </div>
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
            <AlertDialogTitle>¿Eliminar materia?</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminará permanentemente {eliminando?.nombre}.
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
