import { useId, useState } from 'react';
import { FormField, Input, Select } from '../ui';
import { carCatalog, joinModel } from '../../lib/carCatalog';

export default function CarModelField({ value, onChange }) {
  const [brand, setBrand] = useState(() => Object.keys(carCatalog).find(name => value.startsWith(name + ' ')) || '');
  const list = useId();
  const model = brand && value.startsWith(brand + ' ') ? value.slice(brand.length + 1) : value;
  function selectBrand(next) {
    setBrand(next);
    if (next) onChange('');
  }
  return <>
    <FormField label="제조사"><Select value={brand} onChange={e => selectBrand(e.target.value)}>
      <option value="">직접 입력</option>
      {Object.keys(carCatalog).map(name => <option key={name}>{name}</option>)}
    </Select></FormField>
    <FormField label="차종"><Input list={brand ? list : undefined}
      maxLength={120 - (brand ? brand.length + 1 : 0)} value={model}
      onChange={e => onChange(joinModel(brand, e.target.value))}/></FormField>
    {brand && <datalist id={list}>{carCatalog[brand].map(name => <option key={name} value={name}/>)}</datalist>}
  </>;
}
