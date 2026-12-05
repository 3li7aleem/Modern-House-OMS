import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppContext } from '../contexts/AppContext';
import { LanguageProvider } from '../contexts/LanguageContext';
import RequestsScreen from '../screens/RequestsScreen';
import type { Request } from '../types';
import '../index.css';

const desktop = new URLSearchParams(location.search).get('surface') === 'desktop';
const endpoint = 'http://127.0.0.1:4178';
type Role = 'Admin' | 'Seller';

function Pilot() {
  const [role, setRole] = useState<Role>();
  const [requests, setRequests] = useState<Request[]>([]);
  const [status, setStatus] = useState('');
  const run = async (action: string, requestedRole = role, id?: string, publishableKey?: string) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, role: requestedRole, id, desktop, publishableKey })
    });
    const data = await res.json();
    if (!res.ok) throw Error(data.error);
    if (data.requests) setRequests(data.requests);
    setStatus(data.message || '');
  };
  const click = (action: string, chosen?: Role) => void run(action, chosen)
    .then(() => { if (chosen) setRole(chosen); })
    .catch(error => setStatus(error.message));
  const unsupported = async () => { throw Error('Outside the isolated pilot'); };
  return <main className="p-5">
    <h1 className="font-bold">بيئة اختبار معزولة — {desktop ? 'سطح المكتب' : 'موقع الموظفين'}</h1>
    <form className="flex gap-3 my-3" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void run('configure', undefined, undefined, String(data.get('publishableKey')))
        .catch(error => setStatus(error.message));
      event.currentTarget.reset();
    }}>
      <input type="password" name="publishableKey" aria-label="Supabase test publishable key" />
      <button type="submit">تهيئة الاتصال</button>
    </form>
    <div className="flex gap-4 my-4">
      <button onClick={() => click('submit')}>إرسال طلب تجريبي</button>
      <button onClick={() => click('read', 'Seller')}>دخول Firebase — البائع</button>
      <button onClick={() => click('read', 'Admin')}>دخول Firebase — المدير</button>
      {role && <button onClick={() => click('read')}>تحديث الواردة</button>}
      {role === 'Seller' && requests.length > 0 && <button onClick={() =>
        void run('seller-check', role, requests[0].id).catch(error => setStatus(error.message))
      }>اختبار رفض الحذف من الخادم</button>}
    </div>
    <p role="status">{status}</p>
    {role && <AppContext.Provider value={{
      currentUser: { id: 'pilot', role }, requests, orders: [], products: [],
      updateRequestStatus: unsupported, addOrder: unsupported, setSelectedItemId: () => {},
      deleteRequest: async id => { await run('delete', role, id); },
      updateRequest: unsupported, addRequest: unsupported,
    } as unknown as NonNullable<React.ContextType<typeof AppContext>>}><RequestsScreen /></AppContext.Provider>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<LanguageProvider><Pilot /></LanguageProvider>);
