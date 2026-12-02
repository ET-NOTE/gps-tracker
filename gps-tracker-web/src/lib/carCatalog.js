// Brand → model list for the vehicle form (Korean market first). "직접 입력" keeps any other model.
export const carCatalog = {
  '현대': ['그랜저', '쏘나타', '아반떼', '투싼', '싼타페', '팰리세이드', '아이오닉 5', '아이오닉 6', '코나', '캐스퍼', '포터Ⅱ', '스타리아', '마이티', '엑시언트'],
  '기아': ['K3', 'K5', 'K8', 'K9', '쏘렌토', '스포티지', '카니발', '셀토스', 'EV6', 'EV9', '봉고Ⅲ', '레이'],
  '제네시스': ['G70', 'G80', 'G90', 'GV60', 'GV70', 'GV80'],
  'KG모빌리티': ['토레스', '티볼리', '렉스턴'],
  '르노코리아': ['QM6', 'SM6', '그랑 콜레오스'],
  '쉐보레': ['트랙스', '트레일블레이저', '이쿼녹스'],
  '벤츠': ['E-클래스', 'S-클래스', 'GLC', 'GLE'],
  'BMW': ['5 시리즈', '7 시리즈', 'X3', 'X5'],
  '토요타': ['캠리', 'RAV4', '프리우스'],
};

// Model text as stored: "브랜드 모델" (e.g. "현대 그랜저"); the list is only a helper, nothing else reads it.
export const joinModel = (brand, model) => (brand && model ? `${brand} ${model}` : (model || ''));
