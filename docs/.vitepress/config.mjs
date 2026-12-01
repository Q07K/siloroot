import { defineConfig } from 'vitepress';

// SiloRoot 사용자 가이드. 한국어가 맨 위(루트), 영어는 /en/.
// GitHub Pages 주소가 https://q07k.github.io/siloroot/ 라서 base는 /siloroot/.
const REPO = 'https://github.com/Q07K/siloroot';

// 제목 id. VitePress 기본은 NFKD로 풀어 한글이 자모로 쪼개진 id를 만들어서,
// 본문에서 `[...](faq.md#홈-경로에...)`처럼 건 링크가 그 제목으로 가지 못한다.
// 기본과 같게 만들되 끝에 한글을 다시 모은다(NFC).
const rControl = /[\u0000-\u001f]/g;
const rSpecial = /[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'“”‘’<>,.?/]+/g;
const rCombining = /[̀-ͯ]/g;
const slugify = (str) =>
  str
    .normalize('NFKD')
    .replace(rCombining, '')
    .normalize('NFC')
    .replace(rControl, '')
    .replace(rSpecial, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^(\d)/, '_$1')
    .toLowerCase();

const sidebarKo = [
  {
    text: '가이드',
    items: [
      { text: '처음 써 보기', link: '/guide/getting-started' },
      { text: 'SiloRoot가 일하는 방식', link: '/guide/how-it-works' },
      { text: '하루 써 보기', link: '/guide/a-day' },
      { text: '문서 자리', link: '/guide/doc-places' },
      { text: '자주 묻는 것', link: '/guide/faq' },
    ],
  },
  {
    text: '참고',
    items: [
      { text: '만들어지는 폴더', link: '/reference/workspace' },
      { text: '업데이트', link: '/reference/update' },
      { text: '뷰어', link: '/reference/viewer' },
      { text: '사용 기록', link: '/reference/metrics' },
      { text: 'Codex에서 쓰기', link: '/reference/codex' },
    ],
  },
];

const sidebarEn = [
  {
    text: 'Guide',
    items: [
      { text: 'Getting started', link: '/en/guide/getting-started' },
      { text: 'How SiloRoot works', link: '/en/guide/how-it-works' },
      { text: 'A day with SiloRoot', link: '/en/guide/a-day' },
      { text: 'Where documents go', link: '/en/guide/doc-places' },
      { text: 'FAQ', link: '/en/guide/faq' },
    ],
  },
  {
    text: 'Reference',
    items: [
      { text: 'Created files', link: '/en/reference/workspace' },
      { text: 'Updating', link: '/en/reference/update' },
      { text: 'Viewer', link: '/en/reference/viewer' },
      { text: 'Usage log', link: '/en/reference/metrics' },
      { text: 'Use from Codex', link: '/en/reference/codex' },
    ],
  },
];

export default defineConfig({
  base: '/siloroot/',
  title: 'SiloRoot',
  cleanUrls: true,
  lastUpdated: false,
  head: [['link', { rel: 'icon', type: 'image/png', href: '/siloroot/icon.png' }]],
  markdown: {
    anchor: { slugify },
    headers: { slugify },
    toc: { slugify },
  },
  themeConfig: {
    logo: '/icon.png',
    socialLinks: [{ icon: 'github', link: REPO }],
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: '검색', buttonAriaLabel: '검색' },
              modal: {
                displayDetails: '자세히 보기',
                resetButtonTitle: '지우기',
                backButtonTitle: '닫기',
                noResultsText: '찾은 결과가 없습니다',
                footer: { selectText: '열기', navigateText: '움직이기', closeText: '닫기' },
              },
            },
          },
        },
      },
    },
  },
  locales: {
    root: {
      label: '한국어',
      lang: 'ko',
      description: 'AI와 일하며 생긴 기록을 마크다운 폴더 하나에 쌓는 Claude Code 플러그인 SiloRoot의 사용자 가이드',
      themeConfig: {
        nav: [
          { text: '가이드', link: '/guide/getting-started' },
          { text: '참고', link: '/reference/workspace' },
          { text: '바뀐 것', link: `${REPO}/blob/main/CHANGELOG.md` },
        ],
        sidebar: sidebarKo,
        outline: { level: [2, 3], label: '이 쪽에서' },
        docFooter: { prev: '이전', next: '다음' },
        returnToTopLabel: '맨 위로',
        sidebarMenuLabel: '목차',
        darkModeSwitchLabel: '어두운 화면',
        langMenuLabel: '언어',
      },
    },
    en: {
      label: 'English',
      lang: 'en',
      link: '/en/',
      description: 'User guide for SiloRoot, a Claude Code plugin that keeps the record of your work with AI in one folder of Markdown files',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/en/guide/getting-started' },
          { text: 'Reference', link: '/en/reference/workspace' },
          { text: 'Changelog (Korean)', link: `${REPO}/blob/main/CHANGELOG.md` },
        ],
        sidebar: sidebarEn,
        outline: { level: [2, 3] },
      },
    },
  },
});
