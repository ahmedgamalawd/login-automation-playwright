import { expect, test, type Page } from '@playwright/test';

/**
 * module key (from /auth/login `modules[]`) -> side-menu page(s) it unlocks, without the locale prefix.
 * Observed on 2026-12-03 for the school manager (leader). Matched by name; CONFIRM with the frontend team.
 * Modules with no visible menu page (e.g. busses, drivers, settings, todo) are left out on purpose:
 * they are reported as "no menu page known", not as failures.
 */
export const MODULE_ROUTES: Record<string, string[]> = {
  absence_and_latency_report: ['/employee/absence-reports'],
  administration_assistants: ['/employee/administration-assistants'],
  announcements: ['/employee/communications/announcements'],
  applications: ['/employee/applications'],
  attendance_time_table: ['/employee/attendance/time-table'],
  automatic_calls: ['/employee/automatic-calls'],
  behavior_notes_notifications: ['/employee/behavior-notes'],
  calls: ['/employee/customers/calls'],
  chat: ['/employee/chat'],
  chat_groups: ['/employee/general-system-setting/chat-groups'],
  chat_oversight: ['/employee/chat-oversight'],
  classroom_subject_preparation: ['/employee/subject-preparation'],
  classrooms: ['/employee/classes'],
  communication_sms: ['/employee/communications/sms-communications'],
  complains: ['/employee/customers/complains'],
  current_student_opening_balance: ['/employee/current-opening-balance-students'],
  downloads: ['/employee/downloads'],
  dropout: ['/employee/dropout-students'],
  employee_chat_settings: ['/employee/general-system-setting/employee-communication-setting'],
  evaluation_results: ['/assessment-manager/evaluation-results'],
  evaluation_tasks: ['/evaluations-tasks'],
  // Confirmed 2026-12-04: admission_and_registration_manager has only event_registrations and sees /events/dashboard.
  event_registrations: ['/employee/events/dashboard'],
  events: ['/employee/events/school-manager-dashboard'],
  exam_committees: ['/certificates/exam-committees'],
  exam_controls: ['/certificates/exam-controls'],
  formative_test: ['/employee/formative-tesst'], // sic: the app's route is misspelled
  formative_test_report: ['/employee/formative-test-report'],
  free_capacities: ['/general-manager/free-capacities/bus-free-capacities', '/general-manager/free-capacities/classroom-free-capacities'],
  grades: ['/employee/grades'],
  licenses: ['/employee/licenses'],
  media_library: ['/employee/attendance/media-library'],
  meetings: ['/employee/communications/meetings'],
  messages: ['/employee/communications/messages'],
  parent_chat_settings: ['/employee/general-system-setting/parent-communication-setting'],
  parents: ['/employee/parents'],
  power_pi_reports: ['/general-manager/metabase-branches-reports'],
  quiz_reports: ['/employee/quiz-report'],
  reports: ['/employee/customers/reports'],
  student_academic_performance: ['/employee/student-academic-performance'],
  student_leave_permission: ['/employee/leave-permission-requests'],
  student_moments: ['/employee/student-moments'],
  student_opening_balance: ['/employee/opening-balance-students'],
  students: ['/employee/students'],
  subjects: ['/employee/subjects', '/certificates/subjects'], // employee roles / certificates_program_manager
  teacher_virtual_sessions_attendance: ['/employee/teacher_virtual_attendance'],
  teachers: ['/employee/teachers'],
  transportation_subscribed_students: ['/employee/transportation/students/subscribed'],
  view_announcements: ['/employee/my-announcements'],
  visits: ['/employee/customers/visits'],
  withdraw: ['/employee/withdraw'],
};

/**
 * Parent landing page ("خدمات أولياء الأمور") shows one card per service instead of a side menu.
 * module key -> card title. Observed 2026-12-03 for a parent; matched by meaning, CONFIRM with the frontend team.
 * Several modules can share one card (e.g. the four health modules -> "السجلات الصحية").
 */
export const PARENT_MODULE_CARDS: Record<string, string> = {
  chat: 'المحادثات',
  'automatic-call': 'النداء الآلي',
  canteen: 'الكافتيريا',
  canteens: 'الكافتيريا',
  transportation: 'النقل المدرسي',
  attebdance_latens: 'الحضور والتأخير', // sic: the module key is misspelled by the backend
  timeTable: 'الجدول',
  subject_weekly_plan: 'الخطة الأسبوعية',
  certificate_app: 'الشهادات',
  homework: 'الواجبات',
  vlaby_experiments: 'المعامل الافتراضية',
  daily_reports: 'الملاحظات والتقارير اليومية',
  daily_teacher_notes: 'الملاحظات والتقارير اليومية',
  general_quizzes: 'الاختبارات العامة',
  preparation: 'أوراق العمل',
  registration: 'التسجيل',
  transaction: 'المعاملات المالية',
  invoices: 'السندات',
  complains: 'الشكاوى',
  announcement: 'الإعلانات',
  event_registrations: 'الفعاليات',
  module_service_subscriptions: 'اشتراك الخدمات',
  medical_files: 'السجلات الصحية',
  clinic_visits: 'السجلات الصحية',
  clinic_appointments: 'السجلات الصحية',
  vaccination_requests: 'السجلات الصحية',
  student_moments: 'ألبوم أنشطة الطلاب',
};

/** Menu links every logged-in user gets, not tied to a module. */
const ALWAYS_SHOWN = ['/intro', '/notifications-list'];

const normalize = (href: string, locale: string) => {
  const p = href.split(/[?#]/)[0].replace(new RegExp(`^/${locale}(?=/)`), '').replace(/\/$/, '');
  return p || '/';
};
const squash = (t: string) => t.replace(/\s+/g, ' ').trim();

type Shown = { kind: 'side menu' | 'service cards'; items: string[] };

/** What the landing page offers: side-menu page links (employees) or service-card titles (parents). */
async function shownItems(page: Page, locale: string): Promise<Shown> {
  const menu = page.locator('.menu-item').first();
  const cards = page.locator('.app-card__title').first();
  await expect(menu.or(cards), 'landing page shows a side menu or service cards').toBeAttached({ timeout: 15_000 });
  if (await menu.count()) {
    const hrefs = await page.locator(`a[href^="/${locale}/"]`).evaluateAll(els => els.map(e => e.getAttribute('href') ?? ''));
    return { kind: 'side menu', items: [...new Set(hrefs.map(h => normalize(h, locale)))] };
  }
  const titles = await page.locator('.app-card__title').allInnerTexts();
  return { kind: 'service cards', items: [...new Set(titles.map(squash))] };
}

/**
 * What the landing page offers must match the modules returned by /auth/login for the chosen role:
 *  - every returned module with a known page/card is shown (else the user cannot reach a feature they have);
 *  - every shown page/card belongs to a returned module (else the role sees a feature it was not given).
 * Unknown modules/items are reported as warnings, not failures, until the maps are confirmed.
 */
export async function verifyMenuMatchesModules(page: Page, locale: string, modules: string[], tag: string) {
  const shown = await shownItems(page, locale);
  const map: Record<string, string[]> =
    shown.kind === 'side menu'
      ? MODULE_ROUTES
      : Object.fromEntries(Object.entries(PARENT_MODULE_CARDS).map(([m, t]) => [m, [t]]));
  const always = shown.kind === 'side menu' ? ALWAYS_SHOWN : [];

  const allowed = new Set([...always, ...modules.flatMap(m => map[m] ?? [])]);
  const itemToModules = new Map<string, string[]>();
  for (const [m, items] of Object.entries(map)) for (const i of items) itemToModules.set(i, [...(itemToModules.get(i) ?? []), m]);

  // A module can link to a different page per role (e.g. subjects: /employee/... or /certificates/...),
  // so it counts as shown when ANY of its known pages is in the menu.
  const missing = modules
    .filter(m => map[m]?.length && !map[m].some(i => shown.items.includes(i)))
    .map(m => `${m} -> ${map[m].join(' or ')}`);
  const leaked = shown.items
    .filter(i => itemToModules.has(i) && !allowed.has(i))
    .map(i => `${i} (needs module ${itemToModules.get(i)!.join(' or ')})`);
  const unmappedItems = shown.items.filter(i => !itemToModules.has(i) && !always.includes(i));
  const unmappedModules = modules.filter(m => !map[m]);

  const info = test.info();
  info.annotations.push({ type: 'menu', description: `${tag}: ${modules.length} modules, ${shown.items.length} ${shown.kind} items` });
  if (unmappedItems.length) info.annotations.push({ type: 'warning', description: `${tag}: ${shown.kind} items with no known module: ${unmappedItems.join(', ')}` });
  if (unmappedModules.length) info.annotations.push({ type: 'warning', description: `${tag}: modules with nothing known to show: ${unmappedModules.join(', ')}` });

  expect.soft(missing, `${tag}: modules returned by /auth/login but missing from the ${shown.kind}`).toEqual([]);
  expect.soft(leaked, `${tag}: ${shown.kind} shows items for modules the role was NOT given`).toEqual([]);
}
