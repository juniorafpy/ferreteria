'use client';

import { useEffect, useState, useTransition } from 'react';
import { buscarFacturasParaNotaUI } from '../../../_acciones/busqueda';
import { DataTable } from '@/components/ui/DataTable';
import { Field, Input } from '@/components/ui/Campos';
import { EncabezadoPagina } from '@/components/ui/Pagina';
import { comoFilas, type Fila } from '@/lib/ui/datos';

/** Paso 1 de una nota nueva: elegir la factura de venta confirmada a la que se asocia. */
export function SelectorFactura({ tipo }: { tipo: 'credito' | 'debito' }) {
  const [q, setQ] = useState('');
  const [filas, setFilas] = useState<Fila[]>([]);
  const [buscando, start] = useTransition();

  useEffect(() => {
    const t = setTimeout(() => {
      start(async () => setFilas(comoFilas(await buscarFacturasParaNotaUI(q))));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <>
      <EncabezadoPagina
        titulo={tipo === 'credito' ? 'Nueva nota de crédito' : 'Nueva nota de débito'}
        descripcion="Seleccione la factura de venta confirmada a la que corresponde la nota."
      />
      <div className="mb-3 max-w-md">
        <Field etiqueta="Buscar factura" ayuda="Número (ej. 0000123), cliente o RUC/CI" htmlFor="buscar-factura">
          <Input id="buscar-factura" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…" />
        </Field>
      </div>
      <DataTable
        buscar={false}
        filas={filas}
        vacio={buscando ? 'Buscando…' : 'No hay facturas confirmadas que coincidan.'}
        enlace={`/ventas/notas/nuevo?tipo=${tipo}&factura={id}`}
        columnas={[
          { clave: 'numero_completo', titulo: 'Factura', tipo: 'mono' },
          { clave: 'fecha_emision', titulo: 'Emisión', tipo: 'fecha' },
          { clave: 'cliente', titulo: 'Cliente' },
          { clave: 'total_gs', titulo: 'Total', tipo: 'gs' },
        ]}
      />
      <p className="mt-2 text-[11px] text-tenue">
        También puede emitirla desde la ficha de la factura con el botón «Nota de {tipo === 'credito' ? 'crédito' : 'débito'}».
      </p>
    </>
  );
}
