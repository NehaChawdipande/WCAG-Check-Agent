export function Card({ onSave }: { onSave: () => void }) {
  return (
    <div onClick={onSave} style={{ padding: '12px', backgroundColor: '#b0b0b0' }}>
      <img src="/icon.png" />
      <span>Save item</span>
    </div>
  );
}
