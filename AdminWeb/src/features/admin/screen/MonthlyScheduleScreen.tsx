import { useEffect, useState } from 'react';
import { get, ref } from 'firebase/database';
import { firebaseDatabase } from '../../../shared/config/firebase';
import { getLimaDateString } from '../../../shared/utils/date';
import { withTimeout } from '../../../shared/utils/timeout';
import { Button } from '../../../shared/ui/Button';
import { Field } from '../../../shared/ui/Field';
import { useToast } from '../../../shared/ui/toastContext';
import { AdminService, type Bus, type Chofer } from '../services/admin_service';
import { isValidMonth, partitionScheduledDrivers, type MonthlySchedule } from '../services/monthlySchedule';

export const MonthlyScheduleScreen = () => {
  const toast = useToast();
  const [month, setMonth] = useState(() => getLimaDateString().slice(0, 7));
  const [bus, setBus] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [drivers, setDrivers] = useState<Chofer[]>([]);
  const [buses, setBuses] = useState<Bus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setBus('');
    setSelected([]);
    if (!isValidMonth(month)) {
      setError('Selecciona un mes válido.');
      setLoading(false);
      return () => { active = false; };
    }
    withTimeout(Promise.all(['choferes', 'buses', `programacionMensual/${month}`].map(path => get(ref(firebaseDatabase, path)))), 10000)
      .then(([driverSnapshot, busSnapshot, scheduleSnapshot]) => {
        if (!active) return;
        const driverData = driverSnapshot.val() as Record<string, Omit<Chofer, 'dni'>> | null;
        const busData = busSnapshot.val() as Record<string, Omit<Bus, 'placa'>> | null;
        const schedule = scheduleSnapshot.val() as MonthlySchedule | null;
        setDrivers(Object.entries(driverData ?? {}).map(([dni, value]) => ({ ...value, dni })));
        setBuses(Object.entries(busData ?? {}).map(([placa, value]) => ({ ...value, placa })));
        setBus(schedule?.busPrevistoId ?? '');
        setSelected(Object.keys(schedule?.conductores ?? {}));
      })
      .catch(() => { if (active) setError('No se pudo cargar la programación. Verifica la conexión e inténtalo de nuevo.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month, reload]);

  const unavailable = selected.filter(id => !drivers.some(driver => driver.dni === id));
  const { available, previouslySelected } = partitionScheduledDrivers(drivers, selected);
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  const save = async () => {
    setSaving(true);
    try {
      await AdminService.saveMonthlySchedule(month, bus, selected);
      toast.success('Programación mensual guardada.');
    } catch (reason) {
      toast.error((reason as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="assignment-form card monthly-schedule" aria-labelledby="monthly-schedule-title">
        <div className="card-header"><h2 id="monthly-schedule-title">Programar el mes</h2></div>
        <div className="card-body">
          <div className="steps">
          <div>
            <div className="step-label"><span className="step-num">1</span> Seleccionar mes</div>
            <Field id="schedule-month" label="Mes" type="month" value={month} disabled={saving} onChange={event => setMonth(event.target.value)} />
          </div>
          {loading ? <p>Cargando programación…</p> : error ? <div role="alert"><p>{error}</p><Button type="button" variant="secondary" onClick={() => setReload(value => value + 1)}>Reintentar</Button></div> : <>
            <div>
              <div className="step-label"><span className="step-num">2</span> Seleccionar bus</div>
              {bus && !buses.some(item => item.placa === bus) ? <p className="text-muted">El bus {bus} ya no está registrado. Selecciona otro.</p> : null}
              {buses.length === 0 ? <p className="text-muted">No hay buses registrados.</p> : <div className="chip-grid">
                {buses.map(item => <button key={item.placa} type="button" className={`chip${bus === item.placa ? ' is-selected' : ''}`} aria-pressed={bus === item.placa} disabled={saving} onClick={() => setBus(item.placa)}>{item.placa}</button>)}
              </div>}
            </div>
            <div>
              <div className="step-label"><span className="step-num">3</span> Conductores <span className="badge-count">{selected.length}</span></div>
              <div className="chip-grid monthly-driver-grid">
                {available.map(driver => <button type="button" className={`chip${selected.includes(driver.dni) ? ' is-selected' : ''}`} aria-pressed={selected.includes(driver.dni)} disabled={saving} key={driver.dni} onClick={() => toggle(driver.dni)}>{driver.nombre} {driver.apellidos}</button>)}
                {unavailable.map(id => <button type="button" className="chip is-selected" aria-pressed="true" disabled={saving} key={id} onClick={() => toggle(id)}>{id} (no disponible; selecciona para quitar)</button>)}
              </div>
              {!available.length ? <p className="text-muted">No hay conductores activos disponibles.</p> : null}
              {previouslySelected.length ? <p className="text-muted">La programación guardada conserva conductores inactivos: {previouslySelected.map(driver => `${driver.nombre} ${driver.apellidos}`).join(', ')}.</p> : null}
            </div>
          </>}
          </div>
          {!loading && !error ? <Button type="button" disabled={saving || !bus || !buses.some(item => item.placa === bus) || unavailable.length > 0} onClick={save}>{saving ? 'Guardando…' : 'Guardar programación'}</Button> : null}
        </div>
    </section>
  );
};
