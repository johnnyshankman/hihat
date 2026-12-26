import React from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  Button,
  Typography,
} from '@mui/material';

interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmText: string;
  cancelText: string;
  confirmButtonColor:
    | 'primary'
    | 'secondary'
    | 'error'
    | 'info'
    | 'success'
    | 'warning';
  onConfirm: () => void;
  onCancel: () => void;
  /** Start focus on Cancel, so a stray Enter can't confirm a big loss. */
  focusCancel?: boolean;
}

export default function ConfirmationDialog({
  open,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  confirmButtonColor = 'primary',
  onConfirm,
  onCancel,
  focusCancel = false,
}: ConfirmationDialogProps) {
  return (
    <Dialog
      aria-describedby="confirmation-dialog-description"
      aria-labelledby="confirmation-dialog-title"
      fullWidth
      maxWidth="sm"
      onClose={onCancel}
      open={open}
    >
      <DialogTitle id="confirmation-dialog-title">
        <Typography component="span" variant="h6">
          {title}
        </Typography>
      </DialogTitle>
      <DialogContent>
        <DialogContentText component="div" id="confirmation-dialog-description">
          {message}
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button autoFocus={focusCancel} color="primary" onClick={onCancel}>
          {cancelText}
        </Button>
        <Button
          autoFocus={!focusCancel}
          color={confirmButtonColor}
          onClick={onConfirm}
          variant="contained"
        >
          {confirmText}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
