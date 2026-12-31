// templates/invoice/invoiceTemplate.types.ts — Phase 3 STEP 18A Invoice Template Types (v5.80)
import type {
  SaleInvoice,
  SaleInvoiceItem,
  GenerateInvoicePDFOptions,
  InvoicePrintSettings,
  InvoiceSnapshotJson,
  OldMetalLineJson,
  BankAccount,
  Customer,
} from '@/types/phase3/phase3.types';

export interface InvoiceTemplateParams {
  invoice: SaleInvoice;
  items: SaleInvoiceItem[];
  snapshot?: InvoiceSnapshotJson | null | undefined;
  firm?: any;
  customer?: Customer | any | null | undefined;
  amountWords: string;
  cgstBps?: number | undefined;
  sgstBps?: number | undefined;
  payments?:
    | Array<{
        mode?: string;
        paymentMode?: string;
        reference?: string | null;
        notes?: string | null;
        amountPaise: number;
      }>
    | undefined;
  netPaidPaise?: number | undefined;
  oldMetalLines?: OldMetalLineJson[] | undefined;
  defaultBank?: BankAccount | null | undefined;
  printSettings?: InvoicePrintSettings | undefined;
  options?: GenerateInvoicePDFOptions | undefined;
}
