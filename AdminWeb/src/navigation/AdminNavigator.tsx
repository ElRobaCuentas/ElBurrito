import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '../shared/layout/AppShell';
import { ChoferesScreen } from '../features/admin/screen/ChoferesScreen';
import { BusesScreen } from '../features/admin/screen/BusesScreen';
import { MonthlyScheduleScreen } from '../features/admin/screen/MonthlyScheduleScreen';
import { AdminsScreen } from '../features/admin/screen/AdminsScreen';
import { PulsoScreen } from '../features/pulso/screen/PulsoScreen';
import { CronoScreen } from '../features/crono/screen/CronoScreen';

export const AdminNavigator = () => (
  <AppShell>
    <Routes>
      <Route path="/" element={<Navigate to="/pulso" replace />} />
      <Route path="/pulso" element={<PulsoScreen />} />
      <Route path="/crono" element={<CronoScreen />} />
      <Route path="/programacion-mensual" element={<MonthlyScheduleScreen />} />
      <Route path="/choferes" element={<ChoferesScreen />} />
      <Route path="/buses" element={<BusesScreen />} />
      <Route path="/admins" element={<AdminsScreen />} />
      <Route path="*" element={<Navigate to="/pulso" replace />} />
    </Routes>
  </AppShell>
);
