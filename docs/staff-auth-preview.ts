import { signInSupabaseStaff } from '../src/supabaseStaffAuth';

const form = document.querySelector('form')!;
const status = document.querySelector<HTMLElement>('[role=status]')!;
const button = form.querySelector('button')!;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = 'جارٍ التحقق من الحساب…';
  const data = new FormData(form);
  form.reset();
  try {
    const { identity } = await signInSupabaseStaff({
      url: import.meta.env.VITE_SUPABASE_URL,
      publishableKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    }, String(data.get('email')), String(data.get('password')));
    status.textContent = identity.staff_role === 'Admin' ? 'تم الدخول كمدير' : 'تم الدخول كبائع';
  } catch {
    status.textContent = 'تعذر الدخول والتحقق من صلاحية الموظف.';
  } finally {
    button.disabled = false;
  }
});
