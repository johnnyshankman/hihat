import { useState, useEffect, useRef, useCallback } from 'react';
import { Box, ButtonBase, Typography, IconButton } from '@mui/material';

import {
  CheckCircle as SuccessIcon,
  Close as CloseIcon,
  Error as ErrorIcon,
  Info as InfoIcon,
  NotificationsNoneOutlined as BellIcon,
  Warning as WarningIcon,
} from '@mui/icons-material';
import { useUIStore } from '../stores';
import type { Notification } from '../stores/types';
import { hitAreaSx } from '../styles/iconButtonStyles';
import visuallyHidden from '../styles/visuallyHidden';
import focusByTestId from '../utils/focusByTestId';

const TYPES = {
  success: { color: 'success.main', Icon: SuccessIcon, label: 'Success' },
  error: { color: 'error.main', Icon: ErrorIcon, label: 'Error' },
  warning: { color: 'warning.main', Icon: WarningIcon, label: 'Warning' },
  info: { color: 'text.secondary', Icon: InfoIcon, label: 'Info' },
} as const;

/**
 * NotificationSystem component
 *
 * Compact notification panel anchored above the player bar.
 * Each one has a colored left edge and an icon for its type.
 */
export default function NotificationSystem() {
  const notifications = useUIStore((state) => state.notifications);
  const removeNotification = useUIStore((state) => state.removeNotification);
  const clearAllNotifications = useUIStore(
    (state) => state.clearAllNotifications,
  );
  const isExpanded = useUIStore((state) => state.notificationPanelOpen);
  const setIsExpanded = useUIStore((state) => state.setNotificationPanelOpen);

  const [dismissingIds, setDismissingIds] = useState<Set<string>>(new Set());
  // The newest notification, for screen readers. Kept apart from the list so
  // dismissing one doesn't read out the one before it.
  const [announced, setAnnounced] = useState<Notification | null>(null);
  const previousCountRef = useRef(notifications.length);
  const listRef = useRef<HTMLDivElement>(null);

  // Auto-expand when a new notification arrives
  useEffect(() => {
    if (notifications.length > previousCountRef.current) {
      setIsExpanded(true);
      // When several arrive at once, an error matters most.
      const added = notifications.slice(previousCountRef.current);
      setAnnounced(
        added.find((n) => n.type === 'error') ?? added[added.length - 1],
      );
    }
    previousCountRef.current = notifications.length;
  }, [notifications, setIsExpanded]);

  // Auto-collapse when all notifications are cleared
  useEffect(() => {
    if (notifications.length === 0) {
      setIsExpanded(false);
    }
  }, [notifications.length, setIsExpanded]);

  const handleClearAll = useCallback(() => {
    clearAllNotifications();
    focusByTestId('notification-button');
  }, [clearAllNotifications]);

  const handleClose = useCallback(() => {
    setIsExpanded(false);
    focusByTestId('notification-button');
  }, [setIsExpanded]);

  const handleDismiss = useCallback(
    (id: string) => {
      setDismissingIds((prev) => new Set(prev).add(id));
      setTimeout(() => {
        // The focused button is about to go: move on to the next
        // notification's, else the one before it, else the bell.
        const buttons = Array.from(
          listRef.current?.querySelectorAll<HTMLElement>(
            '[data-testid="notification-dismiss"]',
          ) ?? [],
        );
        const index = buttons.indexOf(document.activeElement as HTMLElement);
        if (index !== -1) {
          const next = buttons[index + 1] ?? buttons[index - 1];
          if (next) next.focus();
          else focusByTestId('notification-button');
        }
        removeNotification(id);
        setDismissingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, 200);
    },
    [removeNotification],
  );

  // Always mounted: screen readers only announce changes to a region that was
  // already there. The key makes a repeated message count as a change.
  const announcement = announced && (
    <span key={announced.id}>
      {TYPES[announced.type].label}: {announced.message}
    </span>
  );
  const isUrgent = announced?.type === 'error';
  const liveRegions = (
    <>
      <div role="status" style={visuallyHidden}>
        {!isUrgent && announcement}
      </div>
      <div role="alert" style={visuallyHidden}>
        {isUrgent && announcement}
      </div>
    </>
  );

  if (!isExpanded) {
    return liveRegions;
  }

  const isEmpty = notifications.length === 0;

  const panel = (
    <Box
      aria-label="Notifications"
      data-testid="notification-panel"
      id="notification-panel"
      onKeyDown={(e) => {
        if (e.key === 'Escape') handleClose();
      }}
      role="region"
      sx={{
        position: 'fixed',
        top: 44,
        right: 8,
        zIndex: 2001,
        width: '320px',
        maxHeight: '400px',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'sheet',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: '8px',
        overflow: 'hidden',
        boxShadow: (t) =>
          `0 12px 40px rgba(0,0,0,${t.palette.mode === 'dark' ? 0.7 : 0.25})`,
        animation: 'panelSlideIn 0.2s ease-out',
        '@keyframes panelSlideIn': {
          from: {
            transform: 'translateY(-8px)',
            opacity: 0,
          },
          to: {
            transform: 'translateY(0)',
            opacity: 1,
          },
        },
      }}
    >
      {/* Header */}
      <Box
        sx={{
          px: '12px',
          py: '8px',
          backgroundColor: 'sheetGroup',
          borderBottom: '1px solid',
          borderColor: 'divider',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          minHeight: '36px',
          position: 'relative',
          zIndex: 1,
        }}
      >
        <Typography
          sx={{
            fontSize: '13px',
            color: 'text.secondary',
            fontWeight: 500,
            userSelect: 'none',
          }}
          variant="body2"
        >
          {notifications.length} notification
          {notifications.length !== 1 ? 's' : ''}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
          {notifications.length > 0 && (
            <ButtonBase
              data-testid="notification-clear-all"
              disableRipple
              onClick={handleClearAll}
              sx={{
                ...hitAreaSx,
                borderRadius: '4px',
                fontSize: '12px',
                lineHeight: '16px',
                color: 'text.secondary',
                '&:hover': {
                  color: 'text.primary',
                },
              }}
            >
              Clear
            </ButtonBase>
          )}
          <IconButton
            aria-label="Close notifications"
            data-testid="notification-close"
            onClick={handleClose}
            size="small"
            sx={{
              ...hitAreaSx,
              color: 'text.secondary',
              padding: '2px',
              '&:hover': { color: 'text.primary' },
            }}
          >
            <CloseIcon sx={{ fontSize: '16px' }} />
          </IconButton>
        </Box>
      </Box>

      {/* Empty state */}
      {isEmpty && (
        <Box
          data-testid="notification-empty-state"
          sx={{
            px: '16px',
            py: '28px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '10px',
            animation: 'emptyFadeIn 0.32s ease-out',
            '@keyframes emptyFadeIn': {
              from: { opacity: 0, transform: 'translateY(-2px)' },
              to: { opacity: 1, transform: 'translateY(0)' },
            },
          }}
        >
          <Box
            sx={{
              position: 'relative',
              width: '52px',
              height: '52px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: '50%',
              backgroundColor: 'sheetGroup',
            }}
          >
            <BellIcon
              sx={{
                fontSize: '22px',
                color: 'text.secondary',
              }}
            />
          </Box>
          <Typography
            sx={{
              fontSize: '13px',
              fontWeight: 500,
              color: 'text.primary',
              letterSpacing: '0.2px',
              userSelect: 'none',
            }}
          >
            You&apos;re all caught up
          </Typography>
          <Typography
            sx={{
              fontSize: '11px',
              color: 'text.secondary',
              userSelect: 'none',
              textAlign: 'center',
              lineHeight: 1.4,
            }}
          >
            New notifications will appear here
          </Typography>
        </Box>
      )}

      {/* Notification list */}
      {!isEmpty && (
        <Box
          ref={listRef}
          sx={{
            flexGrow: 1,
            overflowY: 'auto',
            p: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: '4px',
            maxHeight: '340px',
            '&::-webkit-scrollbar': {
              width: '6px',
            },
            '&::-webkit-scrollbar-track': {
              backgroundColor: 'transparent',
            },
            '&::-webkit-scrollbar-thumb': {
              backgroundColor: 'action.disabled',
              borderRadius: '3px',
            },
          }}
        >
          {notifications.map((notification) => {
            const { color, Icon, label } = TYPES[notification.type];
            return (
              <Box
                key={notification.id}
                data-testid="notification-item"
                sx={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  px: '8px',
                  py: '6px',
                  backgroundColor: 'sheetGroup',
                  borderLeft: '3px solid',
                  borderColor: color,
                  borderRadius: '4px',
                  minHeight: '32px',
                  // Scroll a long list rather than squash its rows, which
                  // would spill their text over each other.
                  flexShrink: 0,
                  opacity: dismissingIds.has(notification.id) ? 0 : 1,
                  transition: 'opacity 0.2s ease-out',
                  animation: 'rowSlideIn 0.3s ease-out',
                  '@keyframes rowSlideIn': {
                    from: {
                      transform: 'translateX(30px)',
                      opacity: 0,
                    },
                    to: {
                      transform: 'translateX(0)',
                      opacity: 1,
                    },
                  },
                }}
              >
                <Icon
                  aria-hidden={false}
                  aria-label={label}
                  role="img"
                  sx={{ color, flexShrink: 0, fontSize: 16, mt: '1px' }}
                />
                <Typography
                  sx={{
                    fontSize: '13px',
                    color: 'text.primary',
                    flex: 1,
                    overflowWrap: 'anywhere',
                  }}
                  variant="body2"
                >
                  {notification.message}
                </Typography>
                <IconButton
                  aria-label={`Dismiss: ${notification.message}`}
                  data-testid="notification-dismiss"
                  onClick={() => handleDismiss(notification.id)}
                  size="small"
                  sx={{
                    ...hitAreaSx,
                    color: 'text.secondary',
                    padding: '2px',
                    flexShrink: 0,
                    '&:hover': {
                      color: 'text.primary',
                    },
                  }}
                >
                  <CloseIcon sx={{ fontSize: '14px' }} />
                </IconButton>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );

  return (
    <>
      {liveRegions}
      {panel}
    </>
  );
}
