import React, { useState } from 'react';

interface TeamInviteCardProps {
  memberName: string;
  avatarUrl: string;
  onInvite: (email: string) => void;
  onDismiss: () => void;
}

export function TeamInviteCard({
  memberName,
  avatarUrl,
  onInvite,
  onDismiss,
}: TeamInviteCardProps) {
  const [email, setEmail] = useState('');

  return (
    <div className="bg-white p-6 rounded-xl border border-slate-200">
      {/* 1. EMPTY_HEADING */}
      <h2 className="text-lg font-semibold text-slate-900"></h2>

      <div className="flex items-center gap-3 mt-2">
        {/* 2. MISSING_ALT */}
        <img src={avatarUrl} className="w-10 h-10 rounded-full" />

        {/* 3. LOW_CONTRAST (~2.54:1 on bg-white, below 4.5:1 threshold) */}
        <p className="text-slate-400">
          Invite {memberName} to collaborate on the design system.
        </p>
      </div>

      <div className="mt-4">
        {/* 4. MISSING_FORM_LABEL */}
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="colleague@company.com"
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900"
        />
      </div>

      {/* 5. INLINE_STYLE (CSS / Design-Token Drift) */}
      <div style={{ marginTop: '16px', display: 'flex', gap: '8px' }}>
        {/* 6. NON_INTERACTIVE_CLICK + 7. POSITIVE_TAB_INDEX */}
        <div
          tabIndex={2}
          onClick={() => onInvite(email)}
          className="bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm"
        >
          Send Invite
        </div>

        {/* 8. MISSING_BUTTON_TYPE + 9. REDUNDANT_ROLE */}
        <button
          role="button"
          onClick={onDismiss}
          className="border border-slate-300 bg-white text-slate-800 px-4 py-2 rounded-lg text-sm"
        >
          Cancel
        </button>

        {/* 10. HIDDEN_FOCUSABLE */}
        <a
          href="/help/invites"
          aria-hidden="true"
          className="text-xs text-slate-600 underline self-center"
        >
          Learn more
        </a>
      </div>
    </div>
  );
}