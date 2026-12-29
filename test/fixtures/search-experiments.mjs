const projects = ['인식', '정산', '전투', '검색', '예약', '출고', '편집', '추천'];
const stamp = id => 'run' + String(id).padStart(7, '0');
const filename = id => 'shared/experiments/g' + Math.floor(id / 500) + '/' + stamp(id) + '.md';
function make(id) {
  const project = projects[(id >> 2) % projects.length], live = id % 4 === 3;
  const item = 'model' + Math.floor(id / 4), rev = id % 4 + 1;
  return ['---','type: decision','status: ' + (live ? '확정' : '폐기'), 'tags: ['+project+', 실험]', '---',
    '# ' + project + ' ' + item + ' 실험 ' + stamp(id),
    '## 검증 결과', '- 판별 버전 v' + rev + ' / seed ' + (id * 773 % 100003),
    '- 동일 조건에서 평가 표본 ' + (100 + id % 900) + '건을 적용함. 지연 ' + (id * 53 % 250) + 'ms',
    '- ' + (live ? '최종 채택' : '이전안 폐기') + ' 기준값 ' + (id * 13 % 997) + '점',
    '- 검토 기록 ' + stamp(id) + ' / ' + item + ' / ' + (id%3 ? '재현 확인' : '분산 점검'), ''].join('\n');
}
export { filename, make, stamp };
