// services/phase3/transactionShareService.ts — Phase 3 STEP 20 Transaction Share Service (v5.80)
// Always generates a fresh PDF (never cached), shares via WhatsApp / Email / Print,
// and logs INVOICE_SHARED inside synchronous safeTransaction() (FIX-P3-SAFETX-1).

import { Share } from 'react-native';
import * as MailComposer from 'expo-mail-composer';
import * as Print from 'expo-print';
import { safeTransaction } from '@/db/safeTransaction';
import { generateInvoicePDF } from '@/services/phase3/invoicePdfService';
import { invoiceRepository } from '@/repositories/phase3/invoiceRepository';
import { customerRepository } from '@/repositories/phase3/customerRepository';
import { auditRepository } from '@/repositories/phase1/auditRepository';
import { getDeviceId } from '@/utils/deviceId';
import { ERR } from '@/constants/errorCodes';
import type {
  ShareMethod,
  ShareInvoiceOptions,
  ShareInvoiceResult,
  GenerateInvoicePDFOptions,
} from '@/types/phase3/phase3.types';

const VALID_METHODS: readonly ShareMethod[] = ['WHATSAPP', 'EMAIL', 'PRINT'];

export async function shareInvoice(
  invoiceId: string,
  shareMethod: ShareMethod,
  options?: ShareInvoiceOptions
): Promise<ShareInvoiceResult> {
  if (!invoiceId) throw new Error(ERR.INVOICE_NOT_FOUND);
  if (!VALID_METHODS.includes(shareMethod)) {
    throw new Error('INVALID_SHARE_METHOD');
  }

  // Step 1: Verify invoice.status === POSTED
  const invoice = invoiceRepository.getById(invoiceId);
  if (!invoice) throw new Error(ERR.INVOICE_NOT_FOUND);
  if (options?.firmId && invoice.firmId !== options.firmId) {
    throw new Error(ERR.FIRM_INVOICE_MISMATCH);
  }
  if (invoice.status !== 'POSTED') throw new Error(ERR.INVOICE_NOT_POSTED);

  // Step 2: Generate fresh PDF (never cached)
  const pdfOptions: GenerateInvoicePDFOptions = {};
  if (options?.isReprint !== undefined) {
    pdfOptions.isReprint = options.isReprint;
  }
  const pdfUri = await generateInvoicePDF(invoice.id, invoice.firmId, pdfOptions);

  let shareResult: unknown = null;

  // Step 3–5: Dispatch share channel
  if (shareMethod === 'WHATSAPP') {
    const shareContent: { url: string; message?: string; title?: string } = { url: pdfUri };
    if (options?.message) shareContent.message = options.message;
    if (options?.title) shareContent.title = options.title;
    shareResult = await Share.share(shareContent);
  } else if (shareMethod === 'EMAIL') {
    const isAvailable = await MailComposer.isAvailableAsync();
    if (!isAvailable) {
      throw new Error('EMAIL_NOT_AVAILABLE');
    }

    let customerEmail: string | undefined;
    if (invoice.customerId) {
      const customer = customerRepository.findById(invoice.firmId, invoice.customerId);
      if (customer && (customer as any).email) {
        customerEmail = String((customer as any).email);
      }
    }

    const recipients = options?.recipientEmail
      ? [options.recipientEmail]
      : customerEmail
        ? [customerEmail]
        : [];

    shareResult = await MailComposer.composeAsync({
      recipients,
      subject: options?.subject || `Invoice ${invoice.invoiceNumber || invoice.id}`,
      body:
        options?.body ||
        `Dear Customer,\n\nPlease find attached your invoice ${invoice.invoiceNumber || invoice.id}.\n\nThank you!`,
      attachments: [pdfUri],
    });
  } else {
    shareResult = await Print.printAsync({ uri: pdfUri });
  }

  // Step 6: Log INVOICE_SHARED inside synchronous safeTransaction()
  const deviceId = getDeviceId();
  safeTransaction((tx) => {
    auditRepository.log(tx, {
      firmId: invoice.firmId,
      eventType: 'INVOICE_SHARED',
      entityId: invoice.id,
      deviceId,
      payload: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        shareMethod,
        pdfUri,
        recipient: options?.recipientEmail || null,
      },
    });
  });

  return {
    success: true,
    shareMethod,
    pdfUri,
    shareResult,
  };
}

export const transactionShareService = {
  shareInvoice,
};

export default transactionShareService;
