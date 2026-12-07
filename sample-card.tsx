export function Card({ onSave }: { onSave: () => void }) {
  return (
    <div className="bg-white p-4">
      <button type="button" onClick={onSave}>
        <img src="/icon.png" alt="Save icon" />
        <span className="text-slate-400">Save item</span>
      </button>
    </div>
  );
}