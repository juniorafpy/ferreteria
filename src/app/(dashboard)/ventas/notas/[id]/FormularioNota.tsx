'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition, type ReactNode } from 'react';
import { anularNotaVenta, confirmarNotaVenta, guardarNotaVenta } from '@/server/actions/ventas';
import { calcularTotales, ivaIncluido, type TipoIva } from '@/server/fiscal/iva';
import { MOTIVOS_CON_DEVOLUCION, MOTIVOS_NOTA_CREDITO, MOTIVOS_NOTA_DEBITO } from '@/server/validation/ventas';
import { useTienePermiso } from '@/components/layout/SesionContexto';
import { BadgeEstado } from '@/components/ui/Badge';
import { Aviso, Field, Input, MoneyInput, NumberInput, Select, Textarea } from '@/components/ui/Campos';
import { PanelTotalesIva } from '@/components/ui/PanelTotalesIva';
import { ToolbarDocumento } from '@/components/ui/ToolbarDocumento';
import { comoFilas, leer, num, texto, type Fila, type ResultadoAccion } from '@/lib/ui/datos';
import { formatoCantidad, formatoFecha, formatoGs } from '@/lib/ui/formato';

const ETIQUETAS: Record<string, string> = {
  devolucion_ajuste_precio: 'Devolución y ajuste de precios',
  devolucion: 'Devolución',
  descuento: 'Descuento',
  bonificacion: 'Bonificación',
  credito_incobrable: 'Crédito incobrable',
  recupero_costo: 'Recupero de costo',
  recupero_gasto: 'Recupero de gasto',
  ajuste_precio: 'Ajuste de precio',
};

type LineaUI = {
  detalleFacturaId: number;
  linea: number;
  descripcion: string;
  tipoIva: TipoIva;
  cantidadFacturada: number;
  totalLineaGs: number;
  cantidadDisponible: number;
  disponibleGs: number;
  precioEfectivoGs: number;
  /** Cantidad a devolver (devolución). */
  cantidad: number;
  /** Importe con IVA incluido. */
  montoGs: number;
  /** El usuario escribió el importe (no recalcular desde la cantidad). */
  montoManual: boolean;
};

export function FormularioNota({
  tipo,
  registro,
  factura,
  lateral,
}: {
  tipo: 'credito' | 'debito';
  registro: Fila | null;
  factura: Fila;
  lateral?: ReactNode;
}) {
  const router = useRouter();
  const [ocupado, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [exito, setExito] = useState<string | null>(null);
  const puedeCrear = useTienePermiso('ventas.nota.crear');
  const puedeConfirmar = useTienePermiso('ventas.nota.confirmar');
  const puedeAnular = useTienePermiso('ventas.nota.anular');

  const id = registro ? Number(leer(registro, 'id')) : null;
  const estado = registro ? texto(leer(registro, 'estado')) : 'borrador';
  const editable = estado === 'borrador';
  const credito = tipo === 'credito';
  const motivos = (credito ? MOTIVOS_NOTA_CREDITO : MOTIVOS_NOTA_DEBITO).map((m) => ({ valor: m, etiqueta: ETIQUETAS[m] }));

  const [motivo, setMotivo] = useState<string>(texto(leer(registro, 'motivo')) || (credito ? 'devolucion' : 'ajuste_precio'));
  const [descripcionMotivo, setDescripcionMotivo] = useState(texto(leer(registro, 'descripcion_motivo')));
  const [observacion, setObservacion] = useState(texto(leer(registro, 'observacion')));
  const devolucion = credito && (MOTIVOS_CON_DEVOLUCION as readonly string[]).includes(motivo);
  const montoLibre = !devolucion || motivo === 'devolucion_ajuste_precio';

  // Líneas: saldo por línea de la factura + lo cargado en la nota (si existe)
  const guardadas = useMemo(() => {
    const m = new Map<number, Fila>();
    for (const d of comoFilas(leer(registro, 'detalles'))) m.set(num(leer(d, 'detalle_factura_id')), d);
    return m;
  }, [registro]);
  const [lineas, setLineas] = useState<LineaUI[]>(() =>
    comoFilas(leer(factura, 'lineas')).map((l) => {
      const detId = num(leer(l, 'detalleFacturaId'));
      const g = guardadas.get(detId);
      return {
        detalleFacturaId: detId,
        linea: num(leer(l, 'linea')),
        descripcion: texto(leer(l, 'descripcion')),
        tipoIva: texto(leer(l, 'tipoIva')) as TipoIva,
        cantidadFacturada: num(leer(l, 'cantidadFacturada')),
        totalLineaGs: num(leer(l, 'totalLineaGs')),
        cantidadDisponible: num(leer(l, 'cantidadDisponible')),
        disponibleGs: num(leer(l, 'disponibleGs')),
        precioEfectivoGs: num(leer(l, 'precioEfectivoGs')),
        cantidad: g ? num(leer(g, 'cantidad')) : 0,
        montoGs: g ? num(leer(g, 'total_linea_gs')) : 0,
        montoManual: !!g,
      };
    }),
  );

  const montoDe = (l: LineaUI) => {
    if (!devolucion || (montoLibre && l.montoManual)) return l.montoGs;
    if (l.cantidad <= 0) return 0;
    // Proporcional al total facturado de la línea (igual que el servidor)
    return l.cantidadFacturada > 0 ? Math.round((l.totalLineaGs * l.cantidad) / l.cantidadFacturada) : 0;
  };
  const activas = lineas.filter((l) => (devolucion ? l.cantidad > 0 : l.montoGs > 0));
  const totales = calcularTotales(
    activas.map((l) => {
      const m = montoDe(l);
      return { totalLineaGs: m, ivaGs: ivaIncluido(m, l.tipoIva), tipoIva: l.tipoIva };
    }),
  );

  const cambiar = (i: number, cambio: Partial<LineaUI>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...cambio } : l)));

  const ejecutar = (fn: () => Promise<ResultadoAccion>, alTerminar?: (r: ResultadoAccion & { ok: true }) => void) =>
    start(async () => {
      setError(null);
      setExito(null);
      const r = await fn();
      if (!r.ok) {
        const campos = r.fieldErrors ? Object.values(r.fieldErrors).flat().join(' · ') : '';
        setError([r.error, campos].filter(Boolean).join(': '));
        return;
      }
      alTerminar?.(r);
      router.refresh();
    });

  const datos = () => ({
    id,
    tipo,
    facturaVentaId: num(leer(factura, 'id')),
    motivo: motivo as never,
    descripcionMotivo,
    observacion: observacion || null,
    detalles: activas.map((l) =>
      devolucion
        ? { detalleFacturaId: l.detalleFacturaId, cantidad: l.cantidad, montoGs: montoLibre && l.montoManual ? l.montoGs : null }
        : { detalleFacturaId: l.detalleFacturaId, montoGs: l.montoGs },
    ),
  });

  const guardar = () =>
    ejecutar(
      () => guardarNotaVenta(datos()) as Promise<ResultadoAccion>,
      (r) => {
        const nuevo = Number((r.data as { id: number }).id);
        if (!id) router.replace(`/ventas/notas/${nuevo}`);
        else setExito('Borrador guardado.');
      },
    );
  const confirmar = () =>
    ejecutar(
      async () => {
        const g = (await guardarNotaVenta(datos())) as ResultadoAccion;
        if (!g.ok) return g;
        return confirmarNotaVenta(Number((g.data as { id: number }).id)) as Promise<ResultadoAccion>;
      },
      (r) => {
        const d = r.data as { id: number; numero: string; estadoSifen: string; saldoAFavorGs: number };
        if (!id) router.replace(`/ventas/notas/${d.id}`);
        setExito(
          `Nota ${d.numero} emitida (SIFEN: ${d.estadoSifen})${d.saldoAFavorGs > 0 ? `. Saldo a favor del cliente: ${formatoGs(d.saldoAFavorGs)}` : ''}.`,
        );
      },
    );
  const anular = (m: string) => ejecutar(() => anularNotaVenta(id!, m) as Promise<ResultadoAccion>, () => setExito('Nota anulada.'));

  const titulo = credito ? 'Nota de crédito' : 'Nota de débito';
  const numero = texto(leer(registro, 'numero_completo')) || '(borrador)';
  const facturaNumero = texto(leer(factura, 'numero_completo'));

  return (
    <div className="grid gap-3">
      <ToolbarDocumento
        titulo={`${titulo} ${numero}`}
        subtitulo={`Factura ${facturaNumero} · ${texto(leer(factura, 'receptor_razon_social'))}`}
        estado={<BadgeEstado estado={estado} />}
        onCancelar={() => router.push('/ventas/notas')}
        onGuardar={editable && puedeCrear ? guardar : undefined}
        onConfirmar={editable && puedeConfirmar ? confirmar : undefined}
        etiquetaConfirmar="Emitir"
        onAnular={id && estado !== 'anulado' && puedeAnular ? anular : undefined}
        puedeGuardar={activas.length > 0}
        puedeConfirmar={activas.length > 0 && descripcionMotivo.trim().length >= 3}
        ocupado={ocupado}
      />
      {error ? <Aviso>{error}</Aviso> : null}
      {exito ? <Aviso tipo="exito">{exito}</Aviso> : null}
      {editable && (!puedeCrear || !puedeConfirmar) ? (
        <Aviso>
          Su usuario no tiene permiso para {!puedeCrear ? 'crear' : 'emitir'} notas. Pida al administrador el permiso{' '}
          {!puedeCrear ? 'ventas.nota.crear' : 'ventas.nota.confirmar'} (o ejecute npm run db:seed y vuelva a ingresar).
        </Aviso>
      ) : null}
      {editable && puedeCrear && (activas.length === 0 || descripcionMotivo.trim().length < 3) ? (
        <p className="rounded border border-borde bg-panel px-3 py-2 text-[12px] text-tenue">
          Para habilitar <b>Guardar</b> cargue {devolucion ? 'la cantidad a devolver' : 'el importe'} en al menos una línea; para <b>Emitir</b> además complete la descripción del motivo (mín. 3 letras).
        </p>
      ) : null}
      {!leer(factura, 'misma_sucursal') ? (
        <Aviso>La factura es de otra sucursal: cambie a esa sucursal para emitir la nota.</Aviso>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
        <div className="grid min-w-0 gap-3">
          <section className="grid gap-3 rounded border border-borde bg-panel p-3 sm:grid-cols-4">
            <Field etiqueta="Factura asociada">
              <Link href={`/ventas/facturas/${num(leer(factura, 'id'))}`} className="font-mono text-[13px] text-primario hover:underline">
                {facturaNumero}
              </Link>
            </Field>
            <Field etiqueta="Emisión">
              <span className="text-[13px]">{formatoFecha(leer(factura, 'fecha_emision'))}</span>
            </Field>
            <Field etiqueta="Cliente" className="sm:col-span-2">
              <span className="truncate text-[13px]">
                {texto(leer(factura, 'receptor_razon_social'))} · {texto(leer(factura, 'receptor_numero_documento'))}
                {leer(factura, 'receptor_dv') ? `-${texto(leer(factura, 'receptor_dv'))}` : ''}
              </span>
            </Field>
            <Field etiqueta="Motivo (SIFEN)" requerido htmlFor="motivo">
              <Select id="motivo" value={motivo} disabled={!editable} onChange={(e) => setMotivo(e.target.value)} opciones={motivos} />
            </Field>
            <Field etiqueta="Descripción del motivo" requerido className="sm:col-span-3" htmlFor="desc-motivo">
              <Input
                id="desc-motivo"
                value={descripcionMotivo}
                disabled={!editable}
                maxLength={500}
                onChange={(e) => setDescripcionMotivo(e.target.value)}
                placeholder={credito ? 'Ej.: el cliente devuelve 2 unidades con falla' : 'Ej.: diferencia de precio no facturada'}
              />
            </Field>
            <Field etiqueta="Observación" className="sm:col-span-4" htmlFor="obs">
              <Textarea id="obs" value={observacion} disabled={!editable} onChange={(e) => setObservacion(e.target.value)} />
            </Field>
          </section>

          <section className="min-w-0 overflow-x-auto rounded border border-borde bg-panel">
            <table className="w-full min-w-[720px] text-[12.5px]">
              <thead>
                <tr className="border-b border-borde text-[11px] uppercase tracking-wide text-tenue">
                  <th className="px-2 py-1.5 text-left">#</th>
                  <th className="px-2 py-1.5 text-left">Artículo</th>
                  <th className="px-2 py-1.5 text-right">Facturado</th>
                  {devolucion ? <th className="px-2 py-1.5 text-right">Pend. devolver</th> : null}
                  <th className="px-2 py-1.5 text-right">{credito ? 'Acreditable' : 'Facturado Gs.'}</th>
                  {devolucion ? <th className="w-28 px-2 py-1.5 text-right">Devuelve</th> : null}
                  <th className="w-40 px-2 py-1.5 text-right">Importe (IVA incl.)</th>
                </tr>
              </thead>
              <tbody>
                {lineas.map((l, i) => {
                  const monto = montoDe(l);
                  const excede = credito && monto > l.disponibleGs;
                  return (
                    <tr key={l.detalleFacturaId} className="border-b border-borde/60 last:border-0">
                      <td className="px-2 py-1 text-tenue">{l.linea}</td>
                      <td className="px-2 py-1">
                        {l.descripcion} <span className="text-[11px] text-tenue">({l.tipoIva === 'exenta' ? 'Exenta' : l.tipoIva === 'iva5' ? '5%' : '10%'})</span>
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">{formatoCantidad(l.cantidadFacturada)}</td>
                      {devolucion ? <td className="px-2 py-1 text-right tabular-nums">{formatoCantidad(l.cantidadDisponible)}</td> : null}
                      <td className="px-2 py-1 text-right tabular-nums">{formatoGs(credito ? l.disponibleGs : l.totalLineaGs)}</td>
                      {devolucion ? (
                        <td className="px-2 py-1">
                          <NumberInput
                            aria-label={`Cantidad a devolver de ${l.descripcion}`}
                            value={l.cantidad || null}
                            disabled={!editable || l.cantidadDisponible <= 0}
                            onChange={(v) => cambiar(i, { cantidad: Math.max(0, Math.min(v, l.cantidadDisponible)), montoManual: false })}
                            className="h-7"
                          />
                        </td>
                      ) : null}
                      <td className="px-2 py-1">
                        {montoLibre ? (
                          <MoneyInput
                            aria-label={`Importe de ${l.descripcion}`}
                            value={monto || null}
                            disabled={!editable || (devolucion && l.cantidad <= 0)}
                            onChange={(v) => cambiar(i, { montoGs: v, montoManual: true })}
                            aria-invalid={excede || undefined}
                            className="[&_input]:h-7"
                          />
                        ) : (
                          <div className="text-right tabular-nums">{monto ? formatoGs(monto) : '—'}</div>
                        )}
                        {excede ? <p className="text-right text-[11px] text-peligro">Supera lo acreditable</p> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
          <p className="text-[11px] text-tenue">
            {credito
              ? devolucion
                ? 'La devolución reingresa la mercadería al depósito de la factura, al costo de la venta original. El importe se descuenta de las cuotas pendientes; si la factura ya está cobrada, queda como saldo a favor del cliente.'
                : 'El crédito se descuenta de las cuotas pendientes de la factura; si ya está cobrada, queda como saldo a favor del cliente.'
              : 'La nota de débito genera una cuenta a cobrar nueva sobre la factura, a cobrar en caja.'}
          </p>
        </div>

        <aside className="grid content-start gap-3">
          <PanelTotalesIva totales={totales} />
          {registro && estado !== 'borrador' && credito ? (
            <section className="rounded border border-borde bg-panel p-3 text-[12.5px]">
              <dl className="grid gap-1">
                <div className="flex justify-between">
                  <dt className="text-tenue">Aplicado a cuotas</dt>
                  <dd className="tabular-nums">{formatoGs(leer(registro, 'aplicado_cxc_gs'))}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-tenue">Saldo a favor</dt>
                  <dd className="tabular-nums">{formatoGs(leer(registro, 'saldo_a_favor_gs'))}</dd>
                </div>
              </dl>
            </section>
          ) : null}
          {lateral}
        </aside>
      </div>
    </div>
  );
}
