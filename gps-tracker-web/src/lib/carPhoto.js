const stockModels = [
  [/그랜저|\bgrandeur\b/i, 'grandeur'],
  [/\bK5\b/i, 'k5'],
  [/쏘나타|소나타|\bsonata\b/i, 'sonata'],
  [/\bG80\b/i, 'g80'],
  [/투싼|\btucson\b/i, 'tucson'],
  [/아이오닉\s*5(?!\d)|\bioniq\s*5\b/i, 'ioniq5'],
  [/\bK8\b/i, 'k8'],
  [/아반떼|\b(?:avante|elantra)\b/i, 'avante_cn7'],
  [/쏘렌토|\bsorento\b/i, 'sorento'],
  [/(?:^|[^가-힣])포터|\bporter(?:\s*(?:ii|2))?\b/i, 'porter2'],
  [/마이티|\bmighty\b/i, 'mighty'],
  [/봉고|\bbongo(?:\s*(?:iii|3))?\b/i, 'bongo3'],
];

export function stockPhotoId(model) {
  const name = String(model || '').normalize('NFKC').replace(/^(현대|기아|제네시스)\s*/, '');
  return stockModels.find(([pattern]) => pattern.test(name))?.[1];
}

export const carImageDirectory = (import.meta.env?.BASE_URL ?? '/') + 'car-images/';
