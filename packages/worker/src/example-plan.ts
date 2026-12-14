// The example inspection plan for the synthetic booking app (used by tests and the public example report).
import type { InspectionPlan } from '@tengvori/core';

const book = (slot: string) => [
  { op: 'navigate' as const, path: '/book' },
  { op: 'fill' as const, target: { label: 'Full name' }, value: { synthetic: 'patientName' } },
  { op: 'fill' as const, target: { label: 'Email' }, value: { synthetic: 'patientEmail' } },
  { op: 'select' as const, target: { label: 'Time' }, option: slot },
  { op: 'click' as const, target: { role: 'button', name: 'Confirm booking' } },
];
export const PLAN: InspectionPlan = {
  schema: 'tengvori.plan/1', projectId: 'P-example', revision: 1,
  requirements: [
    { id: 'R1', statement: 'A time slot cannot be booked twice', importance: 'critical', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R2', statement: 'The customer sees a confirmation after booking', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R3', statement: 'A booking can be cancelled', importance: 'important', source: { kind: 'buyer_answer' }, method: 'browser' },
    { id: 'R4', statement: 'A reminder is sent the day before the appointment', importance: 'important', source: { kind: 'buyer_answer' }, method: 'manual' },
    { id: 'R5', statement: 'Patient data is stored encrypted', importance: 'important', source: { kind: 'buyer_answer' }, method: 'source' },
  ],
  cases: [
    { id: 'C1', requirementIds: ['R1'], title: 'Book the same time twice', steps: book('09:00'), repeat: { times: 2 }, assertions: [{ kind: 'textPresent', text: 'This time is no longer available' }] },
    { id: 'C2', requirementIds: ['R2'], title: 'Book once and read the confirmation', steps: book('10:00'), assertions: [{ kind: 'textPresent', text: 'Booking confirmed' }, { kind: 'httpOk' }] },
    { id: 'C3', requirementIds: ['R3'], title: 'Book and cancel', steps: [...book('10:30'), { op: 'click', target: { role: 'button', name: 'Cancel booking' } }], assertions: [{ kind: 'textPresent', text: 'Status: Cancelled' }] },
  ],
  websiteCheck: { enabled: true, viewports: [{ name: 'phone', width: 390, height: 844 }, { name: 'tablet', width: 768, height: 1024 }] },
  syntheticValues: { patientName: 'Test Patient', patientEmail: 'patient.test@example.invalid' },
};

