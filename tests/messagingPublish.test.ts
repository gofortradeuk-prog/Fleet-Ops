import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = process.cwd();

describe('Roster publish -> Messaging Centre queue persistence & loading', () => {
  it('allows hi_devanagari in firestore.rules /messages validation to match /messageTemplates', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    const msgRuleIdx = rules.indexOf('function isValidMessage(');
    assert.ok(msgRuleIdx > 0, 'isValidMessage rule should exist');
    const msgRuleSection = rules.slice(msgRuleIdx, msgRuleIdx + 1800);
    assert.match(
      msgRuleSection,
      /data\.language in \['en', 'hi', 'hi_devanagari'\]/,
      '/messages must accept en, hi, and hi_devanagari so Hindi Devanagari messages do not reject the whole publish batch'
    );
  });

  it('truncates finalText and sanitizes IDs in prepareMessagesForTrips and reports persist errors', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/services/messaging.service.ts'), 'utf8');
    assert.match(src, /const safeTripId = trip\.id\.replace\(\/\[\^a-zA-Z0-9_-\]\/g, '_'\);/);
    assert.match(src, /renderTemplateString\(tpl\.body, vars\)\.slice\(0, 1800\)/);
    assert.match(src, /persistedCount: number;/);
    assert.match(src, /persistError: string \| null;/);
    assert.match(src, /where\('isDeleted', '==', false\)/);
    assert.match(src, /extractFriendlyErrorMessage\(err\)/);
  });

  it('forwards employeesById and guardsById from publishRoster and surfaces messagePersistError', () => {
    const rosterSvc = fs.readFileSync(path.join(ROOT, 'src/services/roster.service.ts'), 'utf8');
    assert.match(rosterSvc, /employeesById\?: Map<string, EmployeeRecord>;/);
    assert.match(rosterSvc, /guardsById\?: Map<string, GuardRecord>;/);
    assert.match(rosterSvc, /messagePersistError: string \| null;/);

    const rosterPage = fs.readFileSync(path.join(ROOT, 'src/pages/roster/RosterPage.tsx'), 'utf8');
    assert.match(rosterPage, /employeesById:\s*employeesByDocId/);
    assert.match(rosterPage, /guardsById:\s*new Map\(guards\.map/);
    assert.match(rosterPage, /if \(res\.messagePersistError\)/);
    assert.match(rosterPage, /\/messaging\?date=/);
    assert.match(rosterPage, /persistToFirestore:\s*activeRoster\.status === 'Published' \|\| hasPersistedTrips/);
  });

  it('scopes MessagingPage queries to dateFilter, supports ?date=, and offers Prepare Queue Now / date switches', () => {
    const msgPage = fs.readFileSync(path.join(ROOT, 'src/pages/messaging/MessagingPage.tsx'), 'utf8');
    assert.match(msgPage, /useSearchParams/);
    assert.match(msgPage, /listScopedMessages\(userProfile, targetDate \|\| undefined\)/);
    assert.match(msgPage, /Prepare Queue Now/);
    assert.match(msgPage, /All Dates/);
    assert.match(msgPage, /otherTripDates/);
  });

  it('routes desktop WhatsApp links to web.whatsapp.com (no whatsapp:// app error) and mobile to wa.me', () => {
    const msgSvc = fs.readFileSync(path.join(ROOT, 'src/services/messaging.service.ts'), 'utf8');
    assert.match(msgSvc, /https:\/\/web\.whatsapp\.com\/send\?phone=/);
    assert.match(msgSvc, /export function buildWhatsAppChatUrl\(/);

    const taxiSvc = fs.readFileSync(path.join(ROOT, 'src/services/taxi.service.ts'), 'utf8');
    assert.match(taxiSvc, /buildWhatsAppChatUrl\(/);
    assert.doesNotMatch(taxiSvc, /https:\/\/wa\.me\//);

    const driverSvc = fs.readFileSync(path.join(ROOT, 'src/services/driverApp.service.ts'), 'utf8');
    assert.match(driverSvc, /buildWhatsAppChatUrl\(/);
    assert.doesNotMatch(driverSvc, /https:\/\/wa\.me\//);
  });

  it('adds time-based greetings ({greeting}) across all employee templates and ensures greetings on legacy templates', () => {
    const msgSvc = fs.readFileSync(path.join(ROOT, 'src/services/messaging.service.ts'), 'utf8');
    assert.match(msgSvc, /export function getTimeBasedGreeting\(/);
    assert.match(msgSvc, /Good Morning/);
    assert.match(msgSvc, /Good Afternoon/);
    assert.match(msgSvc, /Good Evening/);
    assert.match(msgSvc, /सुप्रभात/);
    assert.match(msgSvc, /शुभ दोपहर/);
    assert.match(msgSvc, /शुभ संध्या/);
    assert.match(msgSvc, /export function ensureEmployeeGreetingBody\(/);
    assert.match(msgSvc, /ensureEmployeeGreetingBody\(tpl\.body\)/);
    assert.match(msgSvc, /ensureEmployeeGreetingBody\(resolved\.body\)/);
    assert.match(msgSvc, /\{ key: '\{greeting\}'/);

    const empTemplates = msgSvc.match(/id:\s*'default_EMP_[^']+'[\s\S]*?body:\s*'([^']+)'/g) ?? [];
    assert.equal(empTemplates.length, 15, 'All 15 default employee templates (5 types x 3 languages) should exist');
    for (const block of empTemplates) {
      assert.match(block, /\{greeting\}/, `Employee template missing {greeting}: ${block.slice(0, 60)}`);
    }

    const msgPage = fs.readFileSync(path.join(ROOT, 'src/pages/messaging/MessagingPage.tsx'), 'utf8');
    assert.match(msgPage, /ensureEmployeeGreetingBody\(tplBody\)/);
    assert.match(msgPage, /language:\s*tplLang/);

    const taxiSvc = fs.readFileSync(path.join(ROOT, 'src/services/taxi.service.ts'), 'utf8');
    assert.match(taxiSvc, /getTimeBasedGreeting\(new Date\(\), 'en'\)/);
  });
});
