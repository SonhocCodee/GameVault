import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { shopItem, type ShopLook } from '../../shared/shop.ts';
import { Avatar } from './CommunityWidgets.tsx';
import { ShopBanner, ShopName } from './ShopVisuals.tsx';

type Author = { nickname: string; avatarUrl?: string | null; shopLook?: ShopLook };

function previewPosition(target: HTMLElement) {
  if (!target.isConnected) return null;
  const { top, bottom, left } = target.getBoundingClientRect();
  if (bottom < 0 || top > window.innerHeight) return null;
  const margin = 12;
  const width = Math.min(268, window.innerWidth - margin * 2);
  const height = 152;
  return {
    left: Math.max(margin, Math.min(left, window.innerWidth - margin - width)),
    top: bottom + height + margin > window.innerHeight ? Math.max(margin, top - height - 8) : bottom + 8,
  };
}

export function useProfileHover({ nickname, avatarUrl, shopLook }: Author) {
  const banner = shopItem(shopLook?.banner, 'banner');
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const anchor = useRef<HTMLElement | null>(null);
  const cancel = () => clearTimeout(timer.current);
  const isOpen = position !== null;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!isOpen) return;
    function close() { clearTimeout(timer.current); setPosition(null); }
    function dismiss(event: KeyboardEvent) { if (event.key === 'Escape') close(); }
    function reposition() {
      const next = anchor.current && previewPosition(anchor.current);
      if (!next) { close(); return; }
      setPosition((previous) => previous?.left === next.left && previous.top === next.top ? previous : next);
    }
    window.addEventListener('keydown', dismiss);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('keydown', dismiss);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [isOpen]);

  function show(target: HTMLElement, delay: number) {
    if (!banner) return;
    cancel();
    if (isOpen && anchor.current === target) return;
    timer.current = setTimeout(() => {
      anchor.current = target;
      setPosition(previewPosition(target));
    }, delay);
  }

  function hide() {
    cancel();
    timer.current = setTimeout(() => setPosition(null), 160);
  }

  const trigger: React.HTMLAttributes<HTMLElement> = banner ? {
    onPointerEnter: (event) => { if (event.pointerType !== 'touch') show(event.currentTarget, 180); },
    onPointerLeave: (event) => { if (!event.currentTarget.matches(':focus-visible')) hide(); },
    onFocus: (event) => { if (event.currentTarget.matches(':focus-visible')) show(event.currentTarget, 0); },
    onBlur: hide,
    onClick: () => { cancel(); setPosition(null); },
  } : {};

  const preview = banner && position ? createPortal(
    <div className="gv-profile-hover" style={position} aria-hidden="true" onPointerEnter={cancel} onPointerLeave={hide}>
      <div className="gv-profile-hover-banner"><ShopBanner item={banner} /></div>
      <div className="gv-profile-hover-identity">
        <Avatar name={nickname} url={avatarUrl} look={shopLook} size={39} />
        <strong><ShopName itemId={shopLook?.name}>{nickname}</ShopName></strong>
      </div>
    </div>, document.body,
  ) : null;

  return { trigger, preview };
}

export function AuthorChip({
  author,
  onOpen,
  avatarSize = 26,
  className = "",
  suffix,
}: {
  author: Author;
  onOpen: () => void;
  avatarSize?: number;
  className?: string;
  suffix?: React.ReactNode;
}) {
  const { trigger, preview } = useProfileHover(author);
  return (
    <>
      <button
        type="button"
        className={`gv-link gv-author-chip${className ? ` ${className}` : ""}`}
        aria-label={`Mở hồ sơ ${author.nickname}`}
        {...trigger}
        onClick={(event) => {
          trigger.onClick?.(event);
          onOpen();
        }}
      >
        <Avatar
          name={author.nickname}
          url={author.avatarUrl}
          look={author.shopLook}
          size={avatarSize}
        />
        <span className="gv-author-chip-name">
          <ShopName itemId={author.shopLook?.name}>{author.nickname}</ShopName>
        </span>
        {suffix ? (
          <span className="gv-author-chip-suffix">{suffix}</span>
        ) : null}
      </button>
      {preview}
    </>
  );
}

export function CommentAuthor({
  author,
  onOpen,
}: {
  author: Author;
  onOpen: () => void;
}) {
  return (
    <AuthorChip
      author={author}
      onOpen={onOpen}
      avatarSize={28}
      className="gv-comment-author"
    />
  );
}
