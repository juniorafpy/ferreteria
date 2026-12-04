'use client';

import { useState, useTransition } from 'react';
import { borradorWhatsapp, enviarWhatsapp } from '@/server/actions/whatsapp';
import { useTienePermiso } from '@/components/layout/SesionContexto';
import { Aviso, Boton, Field, Input, Textarea } from './Campos';
import { Modal } from './Modal';

type Tipo = 'factura_venta' | 'nota_venta' | 'presupuesto' | 'cuenta_cobrar';

/**
 * Botón "Enviar por WhatsApp": abre un diálogo con el celular del cliente y el texto sugerido
 * (ambos editables) y lo envía por la sesión de WhatsApp vinculada en Ajustes › WhatsApp.
 */
export function EnviarWhatsapp({
  tipo,
  id,
  etiqueta = 'Enviar por WhatsApp',
  tamano = 'sm',
}: {
  tipo: Tipo;
  id: number;
  etiqueta?: string;
  tamano?: 'sm' | 'md';
}) {
  const puede = useTienePermiso('whatsapp.enviar');
  const [abierto, setAbierto] = useState(false);
  const [numero, setNumero] = useState('');
  const [texto, setTexto] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [exito, setExito] = useState<string | null>(null);
  const [cargando, startCarga] = useTransition();
  const [enviando, startEnvio] = useTransition();

  if (!puede) return null;

  const abrir = () => {
    setAbierto(true);
    setError(null);
    setExito(null);
    startCarga(async () => {
      const r = await borradorWhatsapp(tipo, id);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setNumero(r.data.telefono ?? '');
      setTexto(r.data.texto);
    });
  };

  const enviar = () =>
    startEnvio(async () => {
      setError(null);
      const r = await enviarWhatsapp({ tipo, id, numero, texto });
      if (!r.ok) {
        setError([r.error, ...Object.values(r.fieldErrors ?? {}).flat()].join(' · '));
        return;
      }
      setExito(`Mensaje enviado a ${r.data.numero}.`);
    });

  return (
    <>
      <Boton tamano={tamano} onClick={abrir} title="Enviar por WhatsApp">
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-3.5 fill-current">
          <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.4.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
        </svg>
        {etiqueta}
      </Boton>
      <Modal
        abierto={abierto}
        onCerrar={() => setAbierto(false)}
        titulo="Enviar por WhatsApp"
        pie={
          <>
            <Boton onClick={() => setAbierto(false)}>{exito ? 'Cerrar' : 'Cancelar'}</Boton>
            {!exito ? (
              <Boton variante="primario" onClick={enviar} disabled={cargando || enviando || !numero.trim() || !texto.trim()}>
                {enviando ? 'Enviando…' : 'Enviar'}
              </Boton>
            ) : null}
          </>
        }
      >
        <div className="grid gap-3">
          {error ? <Aviso>{error}</Aviso> : null}
          {exito ? <Aviso tipo="exito">{exito}</Aviso> : null}
          <Field etiqueta="Celular" ayuda="Ej. 0981 123 456. Para otro país, con + y el código." htmlFor="wa-numero">
            <Input id="wa-numero" value={numero} disabled={cargando || !!exito} onChange={(e) => setNumero(e.target.value)} placeholder="0981 123 456" inputMode="tel" />
          </Field>
          <Field etiqueta="Mensaje" htmlFor="wa-texto">
            <Textarea
              id="wa-texto"
              rows={12}
              value={cargando ? 'Preparando mensaje…' : texto}
              disabled={cargando || !!exito}
              onChange={(e) => setTexto(e.target.value)}
              className="font-mono text-[12px]"
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
