// src/utils/leipOficioPDF.ts
// Oficio de asignación de carga académica LEIP (PDF).
// Fuente de datos: leip_asignaciones + leip_materias + leip_grupos_catalogo + sedes + leip_periodos.
// Columnas: MÓDULO / ASIGNATURA / HORARIO Y DÍA / GRUPO / SEDE.
// LEIP es sabatino: el día siempre es Sábado.

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import JSZip from 'jszip';
import { supabase } from '@/lib/supabase';

const PROGRAMA_NOMBRE = 'LICENCIATURA EN EDUCACIÓN E INNOVACIÓN PEDAGÓGICA';
const SIGNATURE_MIN_Y = 190;

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// Fechas "AAAA-MM-DD" como fecha local (evita el desfase UTC en México)
const fechaLocal = (s: string): Date => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};

const textoPeriodo = (inicio: string, fin: string): string => {
  const a = fechaLocal(inicio);
  const b = fechaLocal(fin);
  return `del ${a.getDate()} de ${MESES[a.getMonth()]} al ${b.getDate()} de ${MESES[b.getMonth()]} del ${b.getFullYear()}`;
};

const fechaHoyLarga = (): string =>
  new Date().toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

const limpiarNombreArchivo = (s: string): string =>
  s.replace(/[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ\s]/g, '').replace(/\s+/g, '_');

// ── Tipos internos ──────────────────────────────────────────────────────────

interface FilaOficio {
  modulo: string;
  asignatura: string;
  horario: string;
  grupo: string;
  sede: string;
}

interface DatosDocente {
  nombre: string;
  tipoContrato: string; // 'PERSONAL DOCENTE DE BASE' | 'PERSONAL DOCENTE INVITADO'
  filas: FilaOficio[];
}

interface DatosPeriodo {
  nombre: string;
  textoPeriodo: string;
}

// ── Carga de datos ──────────────────────────────────────────────────────────

async function cargarPeriodo(periodoId: string): Promise<DatosPeriodo> {
  const { data, error } = await supabase
    .from('leip_periodos')
    .select('nombre, fecha_inicio, fecha_fin')
    .eq('id', periodoId)
    .single();
  if (error || !data) throw new Error('Periodo no encontrado');
  return {
    nombre: data.nombre,
    textoPeriodo: textoPeriodo(data.fecha_inicio, data.fecha_fin),
  };
}

/** Arma el bloque de datos del docente a partir de sus asignaciones del periodo. */
async function cargarDocente(
  teacherId: string,
  periodoId: string,
  cache: {
    materias: Map<string, any>;
    grupos: Map<string, any>;
    sedes: Map<string, string>;
  }
): Promise<DatosDocente> {
  const [teaRes, asiRes] = await Promise.all([
    supabase
      .from('teachers')
      .select('name, categories(category)')
      .eq('id', teacherId)
      .maybeSingle(),
    supabase
      .from('leip_asignaciones')
      .select('sede_id, materia_id, grupo_id, dia, hora_inicio, hora_fin')
      .eq('periodo_id', periodoId)
      .eq('teacher_id', teacherId),
  ]);
  if (teaRes.error) throw teaRes.error;
  if (asiRes.error) throw asiRes.error;

  const t: any = teaRes.data || {};
  const cat: any = t.categories;
  const categoria = String((Array.isArray(cat) ? cat[0] : cat)?.category || '').toUpperCase();
  const tipoContrato = categoria.includes('INVITADO')
    ? 'PERSONAL DOCENTE INVITADO'
    : 'PERSONAL DOCENTE DE BASE';

  const filas: FilaOficio[] = (asiRes.data || [])
    .slice()
    .sort((a: any, b: any) => {
      const ma = cache.materias.get(a.materia_id)?.orden ?? 0;
      const mb = cache.materias.get(b.materia_id)?.orden ?? 0;
      if (ma !== mb) return ma - mb;
      const ga = cache.grupos.get(a.grupo_id)?.orden ?? 0;
      const gb = cache.grupos.get(b.grupo_id)?.orden ?? 0;
      if (ga !== gb) return ga - gb;
      return (cache.sedes.get(a.sede_id) || '').localeCompare(
        cache.sedes.get(b.sede_id) || '',
        'es'
      );
    })
    .map((a: any) => {
      const m = cache.materias.get(a.materia_id);
      const horario =
        a.hora_inicio != null && a.hora_fin != null
          ? `${a.dia || 'Sábado'} De ${String(a.hora_inicio).padStart(2, '0')}:00 a ${String(
              a.hora_fin
            ).padStart(2, '0')}:00`
          : 'POR DEFINIR';
      return {
        modulo: m?.modulo_numero || '',
        asignatura: String(m?.nombre || '').toUpperCase(),
        horario,
        grupo: cache.grupos.get(a.grupo_id)?.letra || '',
        sede: cache.sedes.get(a.sede_id) || 'N/D',
      };
    });

  return {
    nombre: String(t.name || 'DOCENTE').toUpperCase(),
    tipoContrato,
    filas,
  };
}

async function cargarCatalogos(periodoId: string) {
  const [mat, gru, sed, asi] = await Promise.all([
    supabase.from('leip_materias').select('id, nombre, modulo_numero, orden'),
    supabase.from('leip_grupos_catalogo').select('id, letra, orden'),
    supabase.from('sedes').select('id, name'),
    supabase
      .from('leip_asignaciones')
      .select('teacher_id')
      .eq('periodo_id', periodoId),
  ]);
  for (const r of [mat, gru, sed, asi] as any[]) if (r.error) throw r.error;

  return {
    materias: new Map<string, any>((mat.data || []).map((m: any) => [m.id, m])),
    grupos: new Map<string, any>((gru.data || []).map((g: any) => [g.id, g])),
    sedes: new Map<string, string>((sed.data || []).map((s: any) => [s.id, s.name])),
    teacherIds: [...new Set((asi.data || []).map((a: any) => a.teacher_id).filter(Boolean))] as string[],
  };
}

// ── Dibujo del oficio ───────────────────────────────────────────────────────

function dibujarOficio(doc: jsPDF, datos: DatosDocente, periodo: DatosPeriodo): void {
  let y = 30;

  // Asunto + lugar/fecha
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('ASUNTO: ASIGNACIÓN DE CARGA ACADÉMICA', 195, 20, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Teziutlán, Pue., ${fechaHoyLarga()}`, 195, 26, { align: 'right' });

  // Destinatario
  doc.setFont('helvetica', 'bold');
  doc.text(datos.nombre, 25, y); y += 5;
  doc.setFont('helvetica', 'normal');
  doc.text(datos.tipoContrato, 25, y); y += 5;
  doc.text('DE LA UPN-212 TEZIUTLÁN', 25, y); y += 5;
  doc.setFont('helvetica', 'bold');
  doc.text('P R E S E N T E', 25, y); y += 8;

  // Intro
  doc.setFont('helvetica', 'normal');
  const intro = `En virtud de reunir características académicas y profesionales específicas; se le ha asignado el siguiente curso en la ${PROGRAMA_NOMBRE}, que corresponde al periodo ${periodo.nombre} (${periodo.textoPeriodo}).`;
  const splitIntro = doc.splitTextToSize(intro, 165);
  doc.text(splitIntro, 25, y, { align: 'justify', maxWidth: 165 });
  y += splitIntro.length * 5 + 3;

  // Tabla
  autoTable(doc, {
    startY: y,
    head: [['MÓDULO', 'ASIGNATURA', 'HORARIO Y DÍA', 'GRUPO', 'SEDE']],
    body: datos.filas.map((f) => [f.modulo, f.asignatura, f.horario, f.grupo, f.sede]),
    theme: 'grid',
    headStyles: {
      fillColor: [200, 200, 200],
      textColor: [0, 0, 0],
      fontStyle: 'bold',
      halign: 'center',
      valign: 'middle',
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
    },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      lineColor: [0, 0, 0],
      lineWidth: 0.3,
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: 18, halign: 'center' },
      1: { cellWidth: 55, halign: 'center' },
      2: { cellWidth: 50 },
      3: { cellWidth: 15, halign: 'center' },
      4: { cellWidth: 32, halign: 'center' },
    },
    margin: { left: 25, right: 25 },
  });

  // Cierre
  let y2 = (doc as any).lastAutoTable.finalY + 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const cierre =
    'Deseándole el mayor de los éxitos en el desempeño de esta tarea, aprovecho la oportunidad para invitarle a que, en el ejercicio de sus funciones, ponga lo mejor de su esfuerzo y dedicación al servicio de la Universidad Pedagógica Nacional Unidad 212 Teziutlán, siguiendo las indicaciones institucionales, estableciendo comunicación permanente con su coordinador(a) y apoyando en las diversas actividades que fortalecen la formación de nuestros alumnos, así como la vida institucional de nuestra universidad.';
  const splitCierre = doc.splitTextToSize(cierre, 165);
  doc.text(splitCierre, 25, y2, { align: 'justify', maxWidth: 165 });
  y2 += splitCierre.length * 5 + 6;

  // Firma
  const signatureY = Math.max(y2, SIGNATURE_MIN_Y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('ATENTAMENTE', 105, signatureY, { align: 'center' });
  doc.text('"EDUCAR PARA TRANSFORMAR"', 105, signatureY + 6, { align: 'center' });
  doc.text('C. JUAN IGNACIO HERNÁNDEZ VÁZQUEZ', 105, signatureY + 24, { align: 'center' });
  doc.setFontSize(9);
  doc.text(
    'DIRECTOR DE LA UNIDAD UPN 212 TEZIUTLÁN DE LA UNIVERSIDAD',
    105,
    signatureY + 29,
    { align: 'center' }
  );
  doc.text('PEDAGÓGICA NACIONAL', 105, signatureY + 33, { align: 'center' });
}

// ── API pública ─────────────────────────────────────────────────────────────

/** Genera y descarga el oficio LEIP de un docente en un periodo. */
export async function generarOficioLeipDocente(
  teacherId: string,
  periodoId: string
): Promise<void> {
  const [{ materias, grupos, sedes }, periodo] = await Promise.all([
    cargarCatalogos(periodoId),
    cargarPeriodo(periodoId),
  ]);
  const datos = await cargarDocente(teacherId, periodoId, { materias, grupos, sedes });
  if (datos.filas.length === 0) {
    throw new Error('El docente no tiene asignaciones en este periodo');
  }

  const doc = new jsPDF({ format: 'letter' });
  dibujarOficio(doc, datos, periodo);
  const archivo = `Oficio_LEIP_${limpiarNombreArchivo(datos.nombre)}_${limpiarNombreArchivo(
    periodo.nombre
  )}.pdf`;
  doc.save(archivo);
}

/** Genera y descarga un ZIP con un oficio por cada docente con asignaciones en el periodo. */
export async function generarOficiosLeipZip(periodoId: string): Promise<{ total: number }> {
  const [{ materias, grupos, sedes, teacherIds }, periodo] = await Promise.all([
    cargarCatalogos(periodoId),
    cargarPeriodo(periodoId),
  ]);

  if (teacherIds.length === 0) {
    throw new Error('No hay docentes con asignaciones en este periodo');
  }

  const zip = new JSZip();
  let total = 0;

  for (const teacherId of teacherIds) {
    const datos = await cargarDocente(teacherId, periodoId, { materias, grupos, sedes });
    if (datos.filas.length === 0) continue;

    const doc = new jsPDF({ format: 'letter' });
    dibujarOficio(doc, datos, periodo);
    zip.file(`Oficio_LEIP_${limpiarNombreArchivo(datos.nombre)}.pdf`, doc.output('blob'));
    total++;
  }

  if (total === 0) {
    throw new Error('No se pudo generar ningún oficio');
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(zipBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Oficios_LEIP_${limpiarNombreArchivo(periodo.nombre)}.zip`;
  link.click();
  URL.revokeObjectURL(url);

  return { total };
}