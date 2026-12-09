// Mail, one conversation, and a model's answers, in the shapes the suites need.
// Every address, message and quote here is invented.
import { graphMessage } from './stubs.js';

// The intake reads a window ending now (`GRAPH_BOOTSTRAP_DAYS`, seven days by
// default), so fixed calendar dates become invisible to it as time passes. The
// fixtures keep their order and spacing relative to the moment the suite runs.
const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
export const T1 = hoursAgo(96);
export const T2 = hoursAgo(95);
export const T3 = hoursAgo(48);
export const T4 = hoursAgo(24);
export const QUOTE_1 = '팝업 캠페인을 요청드립니다.';
export const QUOTE_3 = '모바일만으로 바꿔 주세요.';
export const MADE_UP = '예산은 500만원입니다.';
export const BODY_1 = ['안녕하세요, LG전자 마케팅팀 김현주입니다.', `이번에 OLED evo 신모델 런칭 ${QUOTE_1}`, '기간: 12월 4일 ~ 12월 5일, PC와 모바일', '소재는 아직 확정되지 않았습니다.'].join('\n');
export const BODY_OUT = '확인했습니다. 소재 규격을 알려 주시면 진행하겠습니다.';
export const BODY_3 = [`일정을 12월 5일로, PC는 빼고 ${QUOTE_3}`, '확정 전입니다.'].join('\n');
const SUBJECT = 'OLED evo 신모델 런칭 팝업 캠페인 요청';
export const CONVERSATION = 'AAQk-conv-A';
// `own` is the address of the mailbox the conversation is in, which is also the address its sent reply is from.
const customer = (own) => ({ conversationId: CONVERSATION, to: own, from: 'kim.hero@lg.com', name: '김현주' });

// One conversation with a customer: a request, this mailbox's reply, and a change to the request.
export const requestMail = (own = 'insider@bizmatrixx.com') => [
  graphMessage({ ...customer(own), id: 'in1', internetMessageId: '<in1@lg.com>', subject: SUBJECT, receivedDateTime: T1, text: BODY_1 }),
  graphMessage({ id: 'out1', conversationId: CONVERSATION, internetMessageId: '<out1@bizmatrixx.com>', subject: `RE: ${SUBJECT}`, from: own, to: 'kim.hero@lg.com', receivedDateTime: T2, text: BODY_OUT, folder: 'sent' }),
  graphMessage({ ...customer(own), id: 'in2', internetMessageId: '<in2@lg.com>', subject: `RE: ${SUBJECT}`, receivedDateTime: T3, text: BODY_3 }),
];
export const laterMail = (own = 'insider@bizmatrixx.com') => graphMessage({ ...customer(own), id: 'in3', internetMessageId: '<in3@lg.com>', subject: `RE: ${SUBJECT}`, receivedDateTime: T4, text: '모바일만 12월 5일로 확정합니다.' });
export const samsungMail = (own = 'insider@bizmatrixx.com') => graphMessage({ id: 'sam1', conversationId: 'AAQk-conv-S', internetMessageId: '<sam1@samsung.com>', subject: '갤럭시 사전알림 요청', from: 'park.ji@samsung.com', name: '박지은', to: own, receivedDateTime: T2, text: '갤럭시 사전알림 팝업을 요청드립니다.' });
export const letterMail = (own = 'insider@bizmatrixx.com') => graphMessage({ id: 'news1', conversationId: 'AAQk-conv-N', internetMessageId: '<news1@letters.example>', subject: '[뉴스레터] 이번 주 할인', from: 'news@letters.example', to: own, receivedDateTime: T1, text: '이번 주 할인 소식입니다.' });
export const allMail = (own) => [...requestMail(own), samsungMail(own), letterMail(own)];

const common = {
  summary: '고객 LG전자가 신모델 런칭 팝업을 요청했고, 이튿날 PC를 빼고 모바일만으로 일정을 바꿔 달라고 했습니다.',
  timeline: [
    { messageId: 'm1', summary: 'PC·모바일 팝업 2일 집행 요청' },
    { messageId: 'm3', summary: '모바일만 남기고 일정 변경 요청' },
    { messageId: 'm9', summary: '입력에 없는 메시지를 가리키는 항목' },
  ],
  evidence: [
    { messageId: 'm1', quote: QUOTE_1 },
    { messageId: 'm3', quote: QUOTE_3 },
    { messageId: 'm1', quote: MADE_UP },
    { messageId: 'm9', quote: '입력에 없는 메시지의 인용' },
  ],
  tasks: [
    { title: '소재 규격 확인', owner: '디자인', dueAt: '2026-12-05T00:00:00Z', evidenceMessageIds: ['m1'] },
    { title: '변경된 일정 반영', owner: '운영', dueAt: '', evidenceMessageIds: ['m3', 'm8'] },
  ],
  openQuestions: ['최종 확정 일정'],
};
const campaign = (operation) => ({
  operation, campaignName: 'OLED 팝업 12/5 모바일', objective: '신모델 인지도 확대', brief: '모바일 팝업, 12월 5일 하루.',
  html: '<h1>OLED evo</h1><p>신모델 런칭</p>', css: 'h1{color:#09f}', javascript: 'alert("inert")',
  trigger_settings: { page: '/oled', seconds: 15, nested: { dropped: true } }, segment_settings: { devices: ['mobile'] }, goal_settings: { clicks: 500 },
});

// What the model answers for each step. Messages are named by the aliases the
// server gives them (m1, m2, …); two entries point at messages it was not given.
export function modelAnswer(body) {
  const action = /요청한 단계는 (\w+)이고/.exec(body.messages[0].content)?.[1];
  if (action === 'summarize') return JSON.stringify({ action, ...common, decisions: ['팝업 캠페인 실행 요청임'], nextActions: ['소재 수령 후 일정 확정'] });
  if (action === 'draft_reply') return JSON.stringify({ action, ...common, replySubject: `RE: ${SUBJECT}`, replyBody: '확인했습니다.\n모바일만으로 12월 5일 진행하도록 하겠습니다.', tone: '확인', questionsAsked: ['소재 규격'], confidence: 0.8 });
  if (action === 'check_request') {
    return JSON.stringify({
      action, ...common, isRequest: true, category: '일정 변경', changes: ['PC 철회', '12월 5일 희망'], requestType: '캠페인 실행', campaignType: '팝업',
      trigger: '상세 페이지 15초 체류', targetUrls: ['https://lg.example/oled', 'javascript:alert(1)'], targetSegment: 'TV 상세 페이지 방문 고객',
      urgency: '보통', keyDates: ['2026-12-05'], stakeholders: ['김현주'], missingInfo: ['소재 규격'], confidence: 0.7,
    });
  }
  if (action === 'prepare_campaign') return JSON.stringify({ action, ...common, ...campaign('update') });
  return '{"ok":true}';
}

// The same answers, with the campaign step finding no request to prepare one for.
export const noRequestAnswer = (body) => (/요청한 단계는 (\w+)이고/.exec(body.messages[0].content)?.[1] === 'prepare_campaign'
  ? JSON.stringify({ action: 'prepare_campaign', ...common, ...campaign('no_request') })
  : modelAnswer(body));
