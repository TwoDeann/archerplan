// Task: one cheap read of the enlistment activity (no navigation, no writes).
// Enlistment_V2.js GetAllDropDown (~line 4963): the activity is open when
// EnlistmentRuleConfiguration is non-empty (else the page shows "Enlistment
// Activity is currently not available !"). RegisteredCourses = classes already
// saved for the enlistment term (the Step 3 table).
// ARGS: { timeoutMs }.
const started = performance.now();
const { data, serverDate } = await AP.post("/Enlistment_V2/GetAllDropDown/", {}, { withDate: true, timeoutMs: ARGS.timeoutMs || 10000 });
const rule = (data && data.EnlistmentRuleConfiguration || [])[0] || null;
const student = (data && data.StudentCurrentDetail || [])[0] || null;
const termId = String((rule && rule.ACADEMIC_SESSION_ID) || (student && student.ACADEMIC_SESSION_ID) || "");
const registeredRaw = data && Array.isArray(data.RegisteredCourses) ? data.RegisteredCourses : null;
const registered = (registeredRaw || []).map((row) => AP.normalizeRegistered(row, termId)).filter(Boolean);
const blockers = [];
if (rule) {
  if (Number(rule.IS_PROFILE_COMPLETE) === 0) blockers.push("Your Archers Hub profile is incomplete. Complete it in Archers Hub before enlistment.");
  if (Number(rule.IS_STUDENT_HOLD) === 1) blockers.push("Archers Hub shows a hold on your account.");
  if (Number(rule.FULL_WITHDRAW) === 1) blockers.push("Archers Hub shows a full withdrawal for this term.");
}
if (student && Number(student.CURRICULUM_CREATION_ID) === 0) blockers.push("Archers Hub has not tagged a curriculum to your account yet.");
const slots = AP.pickArray(data, ["TimeSlotDrp"]);
const slot = rule ? slots.find((s) => String(s.SLOT_ID) === String(rule.SLOT_ID)) : null;
return {
  ok: true,
  open: !!rule,
  termId,
  approvalStatusId: Number(student && student.ENLISTMENT_APPROVAL_STATUS_ID || 0),
  maxCredits: rule ? Number(rule.MAX_CREDIT || 0) + Number(rule.MAX_CREDIT_CAN_ENROLL || 0) : null,
  minCredits: rule ? Number(rule.MIN_CREDIT || 0) : null,
  slotName: slot ? AP.text(slot.SLOT_NAME) : "",
  blockers,
  registered,
  registeredAuthoritative: !!registeredRaw,
  serverDate,
  elapsedMs: Math.round(performance.now() - started)
};
