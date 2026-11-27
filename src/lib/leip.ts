// src/lib/leip.ts — tipos y utilidades de la estructura LEIP

export interface LeipMateria {
  id: string;
  nombre: string;
  modulo_numero: string;
  orden: number;
}

export interface LeipPeriodo {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  activo: boolean | null;
}

export interface LeipGrupo {
  id: string;
  letra: string;
  orden: number;
}

export interface Catalogo {
  id: string;
  name: string;
}

export interface LeipAsesorZona {
  id: string;
  teacher_id: string | null;
  periodo_id: string | null;
  sede_id: string | null;
  activo: boolean | null;
  teacher: Catalogo | null;
}

export interface LeipAsignacion {
  id: string;
  periodo_id: string | null;
  sede_id: string | null;
  materia_id: string | null;
  grupo_id: string | null;
  teacher_id: string | null;
  confirmada: boolean | null;
  dia: string;
  hora_inicio: number | null;
  hora_fin: number | null;
  materia: LeipMateria | null;
  grupo: LeipGrupo | null;
  teacher: Catalogo | null;
}

export function mensajeError(err: unknown, porDefecto: string): string {
  const e = err as { code?: string; message?: string } | null;
  if (e?.code === '23505') return 'Ese registro ya existe';
  return e?.message || porDefecto;
}

export function formatoFecha(fecha: string): string {
  return new Date(`${fecha}T00:00:00`).toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}
