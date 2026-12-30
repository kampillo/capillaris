'use client';

import { useEffect, useState } from 'react';
import { useRequireRole } from '@/hooks/use-has-role';
import {
  useStoreSettings,
  useUpdateStoreSettings,
} from '@/hooks/use-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function StoreSettingsPage() {
  const authorized = useRequireRole('admin', 'inventory_manager');
  const { data, isLoading, isError, refetch } = useStoreSettings();
  const update = useUpdateStoreSettings();
  const [national, setNational] = useState('');
  const [local, setLocal] = useState('');
  const [cutoff, setCutoff] = useState('13');
  const [billingEmail, setBillingEmail] = useState('');
  const [returnsContact, setReturnsContact] = useState('');
  const [privacyPolicyUrl, setPrivacyPolicyUrl] = useState('');
  const [holidays, setHolidays] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    setNational(
      data.shippingFeeNationalMxn == null
        ? ''
        : String(data.shippingFeeNationalMxn),
    );
    setLocal(
      data.shippingFeeLocalMxn == null ? '' : String(data.shippingFeeLocalMxn),
    );
    setCutoff(String(data.cutoffHour));
    setBillingEmail(data.billingEmail || '');
    setReturnsContact(data.returnsContact || '');
    setPrivacyPolicyUrl(data.privacyPolicyUrl || '');
    setHolidays((data.holidays || []).join(', '));
  }, [data]);

  if (!authorized) return null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSaved(false);

    const shippingFeeNationalMxn =
      national.trim() === '' ? null : Number(national);
    const shippingFeeLocalMxn = local.trim() === '' ? null : Number(local);
    const cutoffHour = Number(cutoff);

    if (
      (shippingFeeNationalMxn != null &&
        (!Number.isFinite(shippingFeeNationalMxn) ||
          shippingFeeNationalMxn < 0)) ||
      (shippingFeeLocalMxn != null &&
        (!Number.isFinite(shippingFeeLocalMxn) || shippingFeeLocalMxn < 0))
    ) {
      setError(
        'Las tarifas deben quedar vacías (por confirmar) o ser montos MXN ≥ 0.',
      );
      return;
    }

    const holidayList = holidays
      .split(/[,\n]/)
      .map((h) => h.trim())
      .filter(Boolean);

    try {
      await update.mutateAsync({
        shippingFeeNationalMxn,
        shippingFeeLocalMxn,
        cutoffHour,
        timezone: 'America/Hermosillo',
        billingEmail: billingEmail.trim() || null,
        returnsContact: returnsContact.trim() || null,
        privacyPolicyUrl: privacyPolicyUrl.trim() || null,
        holidays: holidayList,
      });
      setSaved(true);
    } catch (err: any) {
      setError(err?.message || 'No se pudo guardar');
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">Envíos de tienda</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Tarifas, corte de surtido, contacto de facturación y avisos legales.
          Deja una tarifa vacía para marcarla como «por confirmar».
        </p>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Cargando…</p>}
      {isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo cargar.{' '}
          <button type="button" className="underline" onClick={() => refetch()}>
            Reintentar
          </button>
        </p>
      )}

      {data && (
        <form onSubmit={onSubmit} className="space-y-4 rounded-lg border p-4">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {saved && (
            <p className="text-sm text-emerald-700">Configuración guardada.</p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="fee-national">Tarifa nacional (MXN)</Label>
            <Input
              id="fee-national"
              type="number"
              min={0}
              step="0.01"
              value={national}
              onChange={(e) => setNational(e.target.value)}
              className="h-11"
              placeholder="Vacío = por confirmar"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fee-local">Tarifa local Hermosillo (MXN)</Label>
            <Input
              id="fee-local"
              type="number"
              min={0}
              step="0.01"
              value={local}
              onChange={(e) => setLocal(e.target.value)}
              className="h-11"
              placeholder="Vacío = por confirmar"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cutoff">Hora de corte (0–23)</Label>
            <Input
              id="cutoff"
              type="number"
              min={0}
              max={23}
              value={cutoff}
              onChange={(e) => setCutoff(e.target.value)}
              className="h-11"
              required
            />
            <p className="text-xs text-muted-foreground">
              Zona horaria fija: America/Hermosillo (UTC−7, sin DST).
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="billing-email">Email de facturación</Label>
            <Input
              id="billing-email"
              type="email"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
              className="h-11"
              placeholder="facturacion@…"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="returns-contact">Contacto de devoluciones</Label>
            <Input
              id="returns-contact"
              value={returnsContact}
              onChange={(e) => setReturnsContact(e.target.value)}
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="privacy-url">URL aviso de privacidad</Label>
            <Input
              id="privacy-url"
              value={privacyPolicyUrl}
              onChange={(e) => setPrivacyPolicyUrl(e.target.value)}
              className="h-11"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="holidays">Días festivos (YYYY-MM-DD)</Label>
            <Input
              id="holidays"
              value={holidays}
              onChange={(e) => setHolidays(e.target.value)}
              className="h-11"
              placeholder="2026-12-25, 2027-01-01"
            />
          </div>
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? 'Guardando…' : 'Guardar'}
          </Button>
        </form>
      )}
    </div>
  );
}
