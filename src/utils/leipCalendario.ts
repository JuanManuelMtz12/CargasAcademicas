// src/utils/leipCalendario.ts
// Calendario académico LEIP (PDF) con el modelo nuevo:
// periodo + sede + módulo + grupo + docente. Una sección por sede, con su coordinador.

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { supabase } from '@/lib/supabase';

const PROGRAMA = 'LICENCIATURA EN EDUCACIÓN E INNOVACIÓN PEDAGÓGICA';
const AZUL: [number, number, number] = [28, 69, 135];
const BLANCO: [number, number, number] = [255, 255, 255];

const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// Las fechas "AAAA-MM-DD" se leen como fecha local. Con new Date('2026-01-28') se
// interpretan como UTC y, en México, el día sale uno antes.
const fechaLocal = (s: string): Date => {
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};

const fechaCorta = (s: string): string => {
  const d = fechaLocal(s);
  return `${d.getDate()} de ${MESES[d.getMonth()]}`;
};

const textoPeriodo = (inicio: string, fin: string): string => {
  const a = fechaLocal(inicio);
  const b = fechaLocal(fin);
  return `del ${a.getDate()} de ${MESES[a.getMonth()]} al ${b.getDate()} de ${MESES[b.getMonth()]} del ${b.getFullYear()}`;
};

async function cargarImagen(ruta: string): Promise<string> {
  try {
    const respuesta = await fetch(ruta);
    const blob = await respuesta.blob();
    return await new Promise((resolve, reject) => {
      const lector = new FileReader();
      lector.onloadend = () => resolve(lector.result as string);
      lector.onerror = reject;
      lector.readAsDataURL(blob);
    });
  } catch (error) {
    console.error('Error cargando imagen:', ruta, error);
    return '';
  }
}

function encabezado(doc: jsPDF, logoPuebla: string, logoUPN: string): number {
  const ancho = doc.internal.pageSize.getWidth();
  const y = 10;
  if (logoPuebla) doc.addImage(logoPuebla, 'PNG', 15, y, 46, 21);
  if (logoUPN) doc.addImage(logoUPN, 'PNG', ancho - 40, y, 25, 21);

  const centro = ancho / 2;
  const maxTexto = ancho - 130; // no se encima con los logos
  let textoY = y + 7;

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('UNIVERSIDAD PEDAGÓGICA NACIONAL', centro, textoY, { align: 'center' });
  textoY += 5;
  doc.text('UNIDAD 212 TEZIUTLÁN, PUE.', centro, textoY, { align: 'center' });
  textoY += 5;
  doc.text('ASIGNACIÓN DE CARGAS ACADÉMICAS', centro, textoY, { align: 'center' });
  textoY += 6;

  doc.setFontSize(12);
  (doc.splitTextToSize(`PROGRAMA: ${PROGRAMA}`, maxTexto) as string[]).forEach((linea) => {
    doc.text(linea, centro, textoY, { align: 'center' });
    textoY += 6;
  });

  return textoY + 5;
}

/**
 * Genera y descarga el calendario académico LEIP de un periodo.
 * Incluye todas las asignaciones, agrupadas por sede, con el coordinador de cada una.
 */
export async function generateLeipPeriodoCalendario(periodoId: string): Promise<void> {
  const { data: periodo, error: errorPeriodo } = await supabase
    .from('leip_periodos')
    .select('nombre, fecha_inicio, fecha_fin')
    .eq('id', periodoId)
    .single();
  if (errorPeriodo || !periodo) throw new Error('Periodo no encontrado');

  const [asi, mat, gru, sed, zon] = await Promise.all([
    supabase
      .from('leip_asignaciones')
      .select('sede_id, materia_id, grupo_id, teacher_id, hora_inicio, hora_fin')
      .eq('periodo_id', periodoId),
    supabase.from('leip_materias').select('id, nombre, modulo_numero, orden'),
    supabase.from('leip_grupos_catalogo').select('id, letra, orden'),
    supabase.from('sedes').select('id, name'),
    supabase
      .from('leip_asesor_periodo_zona')
      .select('teacher_id, sede_id, rol, activo')
      .eq('periodo_id', periodoId),
  ]);
  for (const r of [asi, mat, gru, sed, zon]) if (r.error) throw r.error;

  const asignaciones = (asi.data || []) as any[];
  if (asignaciones.length === 0) throw new Error('Este periodo no tiene asignaciones');

  const materias = new Map<string, any>(((mat.data || []) as any[]).map((m) => [m.id, m]));
  const grupos = new Map<string, any>(((gru.data || []) as any[]).map((g) => [g.id, g]));
  const sedes = new Map<string, string>(((sed.data || []) as any[]).map((s) => [s.id, s.name]));

  // Coordinador activo de cada sede
  const coordinadorDe = new Map<string, string>();
  ((zon.data || []) as any[])
    .filter((z) => z.rol === 'coordinador' && z.activo !== false)
    .forEach((z) => coordinadorDe.set(z.sede_id, z.teacher_id));

  // Nombres de docentes y coordinadores
  const ids = [
    ...new Set(
      [...asignaciones.map((a) => a.teacher_id), ...coordinadorDe.values()].filter(Boolean) as string[]
    ),
  ];
  const nombres = new Map<string, string>();
  if (ids.length > 0) {
    const { data, error } = await supabase.from('teachers').select('id, name').in('id', ids);
    if (error) throw error;
    ((data || []) as any[]).forEach((t) => nombres.set(t.id, t.name));
  }

  // Asignaciones por sede
  const porSede = new Map<string, any[]>();
  asignaciones.forEach((a) => {
    if (!porSede.has(a.sede_id)) porSede.set(a.sede_id, []);
    porSede.get(a.sede_id)!.push(a);
  });
  const sedesOrdenadas = [...porSede.keys()].sort((a, b) =>
    (sedes.get(a) || '').localeCompare(sedes.get(b) || '', 'es')
  );

  const [logoPuebla, logoUPN] = await Promise.all([
    cargarImagen('/logos/puebla.png'),
    cargarImagen('/logos/upn.png'),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
  let y = encabezado(doc, logoPuebla, logoUPN);

  autoTable(doc, {
    startY: y,
    head: [],
    body: [
      ['LICENCIATURA:', PROGRAMA, 'PLAN:', 'MODULAR'],
      [
        'UNIDAD:',
        '212 TEZIUTLÁN\nSEDES REGIONALES',
        'PERIODO:',
        `${periodo.nombre.toUpperCase()}\n${textoPeriodo(periodo.fecha_inicio, periodo.fecha_fin).toUpperCase()}`,
      ],
    ],
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 1.5, lineColor: [0, 0, 0], lineWidth: 0.1, valign: 'middle' },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 28, fillColor: AZUL, textColor: BLANCO },
      1: { cellWidth: 70 },
      2: { fontStyle: 'bold', cellWidth: 22, fillColor: AZUL, textColor: BLANCO },
      3: { cellWidth: 'auto' },
    },
    margin: { left: 15, right: 15 },
  });

  y = (doc as any).lastAutoTable.finalY + 6;

  const inicio = fechaCorta(periodo.fecha_inicio);
  const termino = fechaCorta(periodo.fecha_fin);

  // Una tabla por sede
  sedesOrdenadas.forEach((sedeId) => {
    const filas = porSede
      .get(sedeId)!
      .sort(
        (a, b) =>
          (materias.get(a.materia_id)?.orden ?? 0) - (materias.get(b.materia_id)?.orden ?? 0) ||
          (grupos.get(a.grupo_id)?.orden ?? 0) - (grupos.get(b.grupo_id)?.orden ?? 0)
      );

    const coordinador = coordinadorDe.has(sedeId)
      ? nombres.get(coordinadorDe.get(sedeId)!) || 'POR DEFINIR'
      : 'POR DEFINIR';

    const cuerpo = filas.map((a) => {
      const m = materias.get(a.materia_id);
      const horario =
        a.hora_inicio != null && a.hora_fin != null
          ? `${String(a.hora_inicio).padStart(2, '0')}:00-${String(a.hora_fin).padStart(2, '0')}:00`
          : 'POR DEFINIR';
      return [
        m?.modulo_numero || '',
        (m?.nombre || '').toUpperCase(),
        grupos.get(a.grupo_id)?.letra || '',
        a.teacher_id ? (nombres.get(a.teacher_id) || 'POR DEFINIR').toUpperCase() : 'PENDIENTE',
        horario,
        inicio,
        termino,
      ];
    });

    autoTable(doc, {
      startY: y,
      head: [
        [
          {
            content: `SEDE: ${(sedes.get(sedeId) || 'N/D').toUpperCase()}     COORDINADOR: ${coordinador.toUpperCase()}`,
            colSpan: 7,
            styles: { halign: 'left', fontSize: 9 },
          },
        ],
        ['MÓDULO', 'MATERIA', 'GRUPO', 'DOCENTE', 'SÁBADO', 'INICIO', 'TÉRMINO'],
      ],
      body: cuerpo,
      theme: 'grid',
      styles: {
        fontSize: 7.5,
        cellPadding: 1.8,
        lineColor: [0, 0, 0],
        lineWidth: 0.1,
        halign: 'center',
        valign: 'middle',
      },
      headStyles: { fillColor: AZUL, textColor: BLANCO, fontStyle: 'bold', halign: 'center' },
      columnStyles: {
        0: { cellWidth: 16, fontStyle: 'bold' },
        1: { cellWidth: 50 },
        2: { cellWidth: 13 },
        3: { cellWidth: 46 },
        4: { cellWidth: 22 },
        5: { cellWidth: 20 },
        6: { cellWidth: 20 },
      },
      margin: { left: 15, right: 15 },
    });

    y = (doc as any).lastAutoTable.finalY + 6;
  });

  const nombreArchivo = `Calendario_LEIP_${periodo.nombre.replace(/\s+/g, '_')}.pdf`;
  doc.save(nombreArchivo);
}
