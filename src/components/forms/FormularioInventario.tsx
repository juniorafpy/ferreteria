'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import {
  comoFilas,
  comoRegistro,
  idDeResultado,
  leer,
  num,
  numONulo,
  texto,
  type AccionUI,
  type Fila,
  type Opcion,
  type ResultadoAccion,
} from '@/lib/ui/datos';
import { formatoCantidad, formatoGs, hoyISO } from '@/lib/ui/formato';
import { Aviso, Boton, DateInput, Field, Input, NumberInput, Select, Textarea } from '@/components/ui/Campos';
import { BadgeEstado } from '@/components/ui/Badge';
import { ToolbarDocumento } from '@/components/ui/ToolbarDocumento';
import { Icono } from '@/components/ui/Icono';

type Linea = {
  articuloId: number;
  codigo: string;
  descripcion: string;
  unidad: string;
  permiteDecimales: boolean;
  sistema: number;
  contado: number;
  costo: number;
  observacion: string;
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const difDe = (l: Linea) => r3(l.contado - l.sistema);

function lineaDesdeDetalle(d: Fila): Linea {
  return {
    articuloId: num(leer(d, 'articulo_id')),
    codigo: texto(leer(d, 'articulo.codigo')),
    descripcion: texto(leer(d, 'articulo.descripcion')),
    unidad: texto(leer(d, 'articulo.unidadMedida.codigo')),
    permiteDecimales: Boolean(leer(d, 'articulo.permite_decimales')),
    sistema: num(leer(d, 'cantidad_sistema')),
    contado: num(leer(d, 'cantidad_contada')),
    costo: num(leer(d, 'costo_unitario_gs')),
    observacion: texto(leer(d, 'observacion')),
  };
}

function lineaDesdeStock(f: Fila): Linea {
  const cantidad = num(leer(f, 'cantidad'));
  return {
    articuloId: num(leer(f, 'articulo_id')),
    codigo: texto(leer(f, 'codigo')),
    descripcion: texto(leer(f, 'descripcion')),
    unidad: texto(leer(f, 'unidad')),
    permiteDecimales: Boolean(leer(f, 'permite_decimales')),
    sistema: cantidad,
    contado: cantidad,
    costo: num(leer(f, 'costo_promedio_gs')),
    observacion: '',
  };
}

export function FormularioInventario({
  registro,
  depositos,
  listaHref,
  guardar,
  confirmar,
  anular,
  cargarLineas,
}: {
  registro: Fila | null;
  depositos: Opcion[];
  listaHref: string;
  guardar: AccionUI;
  confirmar: AccionUI;
  anular: AccionUI;
  cargarLineas: AccionUI;
}) {
  const router = useRouter();
  const id = registro ? num(leer(registro, 'id')) || null : null;
  const numero = texto(leer(registro, 'numero'));

  const [fecha, setFecha] = useState(() => texto(leer(registro, 'fecha')) || hoyISO());
  const [depositoId, setDepositoId] = useState(() => texto(leer(registro, 'deposito_id')));
  const [observacion, setObservacion] = useState(() => texto(leer(registro, 'observacion')));
  const [estado, setEstado] = useState(() => texto(leer(registro, 'estado')) || 'borrador');
  const [lineas, setLineas] = useState<Linea[]>(() => comoFilas(leer(registro, 'detalles')).map(lineaDesdeDetalle));
  const [ajustes, setAjustes] = useState(() => ({
    merma: numONulo(leer(registro, 'ajuste_merma_id')),
    sobrante: numONulo(leer(registro, 'ajuste_sobrante_id')),
  }));
  const [res, setRes] = useState<ResultadoAccion | null>(null);
  const [mensaje, setMensaje] = useState('');
  const [ocupado, start] = useTransition();
  const [cargando, setCargando] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [resultados, setResultados] = useState<Fila[]>([]);
  const [filtro, setFiltro] = useState('');
  const [soloDiferencias, setSoloDiferencias] = useState(false);

  const editable = estado === 'borrador';
  const totales = useMemo(() => {
    let conDiferencia = 0;
    let merma = 0;
    let sobrante = 0;
    for (const l of lineas) {
      const d = difDe(l);
      if (Math.abs(d) < 1e-6) continue;
      conDiferencia++;
      if (d < 0) merma += Math.round(-d * l.costo);
      else sobrante += Math.round(d * l.costo);
    }
    return { conDiferencia, merma, sobrante };
  }, [lineas]);

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return lineas.filter((l) => {
      if (soloDiferencias && Math.abs(difDe(l)) < 1e-6) return false;
      if (!q) return true;
      return l.codigo.toLowerCase().includes(q) || l.descripcion.toLowerCase().includes(q);
    });
  }, [lineas, filtro, soloDiferencias]);

  const payload = () => ({
    ...(id ? { id } : {}),
    fecha,
    depositoId: Number(depositoId),
    observacion: observacion || null,
    detalles: lineas.map((l) => ({
      articuloId: l.articuloId,
      cantidadContada: l.contado,
      observacion: l.observacion || null,
    })),
  });

  const validarCabecera = () => {
    if (!depositoId) return 'Seleccione un depósito.';
    if (!lineas.length) return 'Cargue al menos un artículo para el conteo.';
    return null;
  };

  const onGuardar = () =>
    start(async () => {
      const error = validarCabecera();
      if (error) {
        setRes({ ok: false, error });
        setMensaje('');
        return;
      }
      const r = await guardar(payload());
      setRes(r);
      if (!r.ok) {
        setMensaje('');
        return;
      }
      setMensaje(id ? 'Inventario guardado.' : 'Inventario guardado. Complete el conteo y confirme.');
      const nid = idDeResultado(r);
      if (!id && nid) router.push(`${listaHref}/${nid}`);
      router.refresh();
    });

  const onConfirmar = () => {
    if (!id) return;
    start(async () => {
      const error = validarCabecera();
      if (error) {
        setRes({ ok: false, error });
        setMensaje('');
        return;
      }
      const rg = await guardar(payload());
      if (!rg.ok) {
        setRes(rg);
        setMensaje('');
        return;
      }
      const rc = await confirmar(id);
      setRes(rc);
      if (!rc.ok) {
        setMensaje('');
        return;
      }
      setMensaje('Inventario confirmado.');
      setEstado('confirmado');
      const d = comoRegistro(rc.data);
      const merma = numONulo(leer(d, 'ajusteMermaId'));
      const sobrante = numONulo(leer(d, 'ajusteSobranteId'));
      setAjustes({ merma, sobrante });
      setMensaje(
        merma || sobrante
          ? 'Inventario confirmado. Se generaron los ajustes de stock por las diferencias.'
          : 'Inventario confirmado sin diferencias: no se generaron ajustes.',
      );
      router.refresh();
    });
  };

  const onAnular = (motivo: string) => {
    if (!id) return;
    start(async () => {
      const r = await anular(id, motivo);
      setRes(r);
      if (r.ok) {
        setMensaje('Inventario anulado.');
        setEstado('anulado');
        router.refresh();
      } else {
        setMensaje('');
      }
    });
  };

  const cambiarDeposito = (v: string) => {
    if (v === depositoId) return;
    if (lineas.length && !window.confirm('Al cambiar el depósito se quitarán las líneas cargadas. ¿Continuar?')) return;
    setDepositoId(v);
    setLineas([]);
    setResultados([]);
  };

  const cargarExistencias = async () => {
    if (!depositoId) {
      setRes({ ok: false, error: 'Seleccione un depósito.' });
      setMensaje('');
      return;
    }
    setCargando(true);
    const r = await cargarLineas({ depositoId: Number(depositoId) });
    setCargando(false);
    if (!r.ok) {
      setRes(r);
      setMensaje('');
      return;
    }
    const nuevas = comoFilas(r.data).map(lineaDesdeStock);
    setLineas((prev) => {
      const mapa = new Map(prev.map((l) => [l.articuloId, l]));
      for (const n of nuevas) {
        const existente = mapa.get(n.articuloId);
        if (existente) {
          existente.sistema = n.sistema;
          existente.costo = n.costo;
        } else {
          mapa.set(n.articuloId, n);
        }
      }
      return [...mapa.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
    });
    setRes({ ok: true });
    setMensaje(
      nuevas.length
        ? `Se cargaron ${nuevas.length} artículos con existencia en el depósito.`
        : 'No hay artículos con existencia en este depósito. Puede agregarlos por código o descripción.',
    );
  };

  const buscar = async () => {
    if (!depositoId) {
      setRes({ ok: false, error: 'Seleccione un depósito.' });
      setMensaje('');
      return;
    }
    if (!busqueda.trim()) {
      setResultados([]);
      return;
    }
    setCargando(true);
    const r = await cargarLineas({ depositoId: Number(depositoId), q: busqueda.trim() });
    setCargando(false);
    if (!r.ok) {
      setRes(r);
      setMensaje('');
      return;
    }
    const filas = comoFilas(r.data);
    setResultados(filas);
    setRes(null);
    setMensaje(
      filas.length
        ? `${filas.length} coincidencia(s). Haga clic en un artículo para agregarlo al conteo.`
        : 'No se encontraron artículos con ese código o descripción.',
    );
  };

  const agregarArticulo = (f: Fila) => {
    const n = lineaDesdeStock(f);
    if (lineas.some((l) => l.articuloId === n.articuloId)) {
      setRes({ ok: false, error: `${n.codigo} ya está en el conteo.` });
      return;
    }
    setLineas((prev) => [...prev, n].sort((a, b) => a.codigo.localeCompare(b.codigo)));
    setBusqueda('');
    setResultados([]);
    setRes(null);
    setMensaje('');
  };

  const actualizar = (articuloId: number, cambios: Partial<Linea>) =>
    setLineas((prev) => prev.map((l) => (l.articuloId === articuloId ? { ...l, ...cambios } : l)));

  const quitar = (articuloId: number) => setLineas((prev) => prev.filter((l) => l.articuloId !== articuloId));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (editable) onGuardar();
      }}
      className="flex flex-col gap-3"
    >
      <ToolbarDocumento
        titulo={id ? `Inventario físico ${numero}` : 'Nuevo: inventario físico'}
        subtitulo={
          editable
            ? 'Cargue las existencias, registre lo contado y confirme para generar los ajustes.'
            : 'Documento no editable'
        }
        estado={<BadgeEstado estado={estado} />}
        onNuevo={() => router.push(`${listaHref}/nuevo`)}
        onGuardar={editable ? onGuardar : undefined}
        onConfirmar={editable && id ? onConfirmar : undefined}
        onAnular={id && estado !== 'anulado' ? onAnular : undefined}
        onCancelar={() => router.push(listaHref)}
        puedeGuardar={editable}
        puedeConfirmar={editable && !!id}
        ocupado={ocupado}
        etiquetaConfirmar="Confirmar y ajustar stock"
      />

      {res ? (
        res.ok ? (
          <Aviso tipo="exito">{mensaje || 'Operación realizada correctamente.'}</Aviso>
        ) : (
          <Aviso>{res.error}</Aviso>
        )
      ) : mensaje ? (
        <Aviso tipo="info">{mensaje}</Aviso>
      ) : null}

      <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="rounded border border-borde bg-panel p-4">
            <div className="grid gap-3 md:grid-cols-[150px_1fr]">
              <Field etiqueta="Fecha" requerido>
                <DateInput value={fecha} onChange={setFecha} disabled={!editable} />
              </Field>
              <Field etiqueta="Depósito" requerido>
                <Select
                  opciones={depositos}
                  placeholder="Seleccione un depósito"
                  value={depositoId}
                  onChange={(e) => cambiarDeposito(e.target.value)}
                  disabled={!editable}
                />
              </Field>
              <Field etiqueta="Observación" className="md:col-span-2">
                <Textarea
                  value={observacion}
                  onChange={(e) => setObservacion(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  disabled={!editable}
                />
              </Field>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 rounded border border-borde bg-panel p-3">
            <Boton onClick={cargarExistencias} disabled={!editable || !depositoId || cargando}>
              <Icono nombre="importar" className="size-3.5" /> Cargar existencias del depósito
            </Boton>
            <div className="relative flex min-w-64 flex-1 items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-tenue">
                Agregar artículo
                <Input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      buscar();
                    }
                    if (e.key === 'Escape') setResultados([]);
                  }}
                  placeholder="Código o descripción (Enter para buscar)"
                  disabled={!editable || !depositoId}
                />
              </label>
              <Boton onClick={buscar} disabled={!editable || !depositoId || cargando || !busqueda.trim()}>
                Buscar
              </Boton>
              {resultados.length ? (
                <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-auto rounded border border-borde bg-panel shadow-lg">
                  {resultados.map((f) => {
                    const aid = num(leer(f, 'articulo_id'));
                    const ya = lineas.some((l) => l.articuloId === aid);
                    return (
                      <button
                        key={aid}
                        type="button"
                        onClick={() => agregarArticulo(f)}
                        disabled={ya}
                        className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[12.5px] hover:bg-panel-2 disabled:opacity-50"
                      >
                        <span className="font-mono text-[11px] text-tenue">{texto(leer(f, 'codigo'))}</span>
                        <span className="min-w-0 flex-1 truncate">{texto(leer(f, 'descripcion'))}</span>
                        <span className="tabular-nums text-tenue">{formatoCantidad(leer(f, 'cantidad'))}</span>
                        {ya ? <span className="text-[10px] uppercase text-tenue">En conteo</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>

          <div className="rounded border border-borde bg-panel">
            <div className="flex flex-wrap items-center gap-3 border-b border-borde px-3 py-2">
              <Input
                value={filtro}
                onChange={(e) => setFiltro(e.target.value)}
                placeholder="Filtrar líneas…"
                className="h-7 max-w-64"
              />
              <label className="inline-flex items-center gap-2 text-[12px]">
                <input
                  type="checkbox"
                  checked={soloDiferencias}
                  onChange={(e) => setSoloDiferencias(e.target.checked)}
                  className="accent-primario"
                />
                Solo con diferencia
              </label>
              <span className="ml-auto text-[11px] text-tenue">
                {visibles.length} de {lineas.length} líneas
              </span>
            </div>
            <div className="max-h-[60vh] overflow-auto">
              <table className="w-full border-collapse text-[12.5px]">
                <thead className="sticky top-0 z-10 bg-panel-2 text-left text-[10.5px] uppercase tracking-wide text-tenue">
                  <tr>
                    <th className="px-2 py-1.5 font-semibold">Código</th>
                    <th className="px-2 py-1.5 font-semibold">Artículo</th>
                    <th className="px-2 py-1.5 font-semibold">Unidad</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Sistema</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Contado</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Diferencia</th>
                    <th className="px-2 py-1.5 text-right font-semibold">Costo</th>
                    <th className="px-2 py-1.5 font-semibold">Observación</th>
                    <th className="w-8 px-1 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((l) => {
                    const d = difDe(l);
                    return (
                      <tr key={l.articuloId} className="border-t border-borde/70 hover:bg-panel-2/60">
                        <td className="whitespace-nowrap px-2 py-1 font-mono text-[11px] text-tenue">{l.codigo}</td>
                        <td className="min-w-56 px-2 py-1">{l.descripcion}</td>
                        <td className="px-2 py-1 text-[11px] text-tenue">{l.unidad}</td>
                        <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums">{formatoCantidad(l.sistema)}</td>
                        <td className="px-2 py-1">
                          <NumberInput
                            value={l.contado}
                            onChange={(v) => actualizar(l.articuloId, { contado: v })}
                            decimales={l.permiteDecimales}
                            disabled={!editable}
                            className="h-7 w-24"
                            aria-label={`Cantidad contada de ${l.codigo}`}
                          />
                        </td>
                        <td
                          className={`whitespace-nowrap px-2 py-1 text-right tabular-nums ${
                            d > 0 ? 'text-exito' : d < 0 ? 'text-peligro' : 'text-tenue'
                          }`}
                        >
                          {d > 0 ? '+' : ''}
                          {formatoCantidad(d)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-right tabular-nums text-tenue">
                          {formatoGs(l.costo, false)}
                        </td>
                        <td className="px-2 py-1">
                          <Input
                            value={l.observacion}
                            onChange={(e) => actualizar(l.articuloId, { observacion: e.target.value })}
                            maxLength={255}
                            disabled={!editable}
                            className="h-7 min-w-40"
                            placeholder="Opcional"
                          />
                        </td>
                        <td className="px-1 py-1">
                          {editable ? (
                            <button
                              type="button"
                              onClick={() => quitar(l.articuloId)}
                              title="Quitar línea"
                              className="rounded p-1 text-tenue hover:bg-peligro/10 hover:text-peligro"
                            >
                              <Icono nombre="cerrar" className="size-3.5" />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                  {!visibles.length ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-8 text-center text-[12px] text-tenue">
                        {lineas.length
                          ? 'Ninguna línea coincide con el filtro.'
                          : 'Sin líneas. Use “Cargar existencias del depósito” o agregue artículos por código/descripción.'}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <aside className="flex flex-col gap-3">
          <div className="rounded border border-borde bg-panel p-3">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-tenue">Resumen del conteo</h2>
            <dl className="grid grid-cols-2 gap-y-1.5 text-[12.5px]">
              <dt className="text-tenue">Líneas</dt>
              <dd className="text-right tabular-nums">{lineas.length}</dd>
              <dt className="text-tenue">Con diferencia</dt>
              <dd className="text-right tabular-nums">{totales.conDiferencia}</dd>
              <dt className="text-tenue">Merma estimada</dt>
              <dd className="text-right tabular-nums text-peligro">{formatoGs(totales.merma)}</dd>
              <dt className="text-tenue">Sobrante estimado</dt>
              <dd className="text-right tabular-nums text-exito">{formatoGs(totales.sobrante)}</dd>
            </dl>
            <p className="mt-2 border-t border-borde pt-2 text-[11px] text-tenue">
              Al confirmar se recalculan las diferencias contra el stock vigente y se generan ajustes de merma y/o
              sobrante.
            </p>
          </div>

          {ajustes.merma || ajustes.sobrante ? (
            <div className="rounded border border-borde bg-panel p-3">
              <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-tenue">Ajustes generados</h2>
              <div className="flex flex-col gap-1 text-[12.5px]">
                {ajustes.merma ? (
                  <Link href={`/ajustes/ajustes-stock/${ajustes.merma}`} className="text-primario hover:underline">
                    Merma · ajuste #{ajustes.merma}
                  </Link>
                ) : null}
                {ajustes.sobrante ? (
                  <Link href={`/ajustes/ajustes-stock/${ajustes.sobrante}`} className="text-primario hover:underline">
                    Sobrante · ajuste #{ajustes.sobrante}
                  </Link>
                ) : null}
              </div>
            </div>
          ) : null}

          {estado === 'anulado' ? (
            <div className="rounded border border-borde bg-panel p-3 text-[12px] text-tenue">
              Inventario anulado. Si estaba confirmado, sus ajustes y asientos fueron revertidos.
            </div>
          ) : null}
        </aside>
      </div>
      <button type="submit" hidden />
    </form>
  );
}
