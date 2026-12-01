import { redirect } from 'next/navigation'

// Moved: demo leads + "Talk to us" requests live at /admin/leads.
export default function Page() { redirect('/admin/leads') }
