import React from 'react';

// Small inline-SVG icons for the live pitch (no external image files).

// Corner flag on its pole.
export const CornerFlagIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-7' }) => (
  <svg viewBox="0 0 20 28" className={className} aria-hidden="true">
    <line x1="4" y1="2" x2="4" y2="27" stroke="#f5f5f5" strokeWidth="2" strokeLinecap="round" />
    <polygon points="4,3 18,8 4,13" fill="#ffd400" stroke="#b89a00" strokeWidth="0.8" />
  </svg>
);

// Referee card (yellow or red).
export const CardIcon: React.FC<{ color: 'yellow' | 'red'; className?: string }> = ({ color, className = 'w-6 h-8' }) => (
  <svg viewBox="0 0 24 32" className={className} aria-hidden="true">
    <rect x="3" y="2" width="18" height="28" rx="2.5" fill={color === 'yellow' ? '#ffd400' : '#e0242b'} stroke="rgba(0,0,0,0.45)" strokeWidth="1.2" />
  </svg>
);
