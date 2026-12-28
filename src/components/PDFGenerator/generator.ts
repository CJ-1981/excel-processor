import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as numberToWords from 'number-to-words';
import { loadKoreanFont, containsKorean, setFontForText, isKoreanFontLoaded } from '../../utils/pdfFonts';
import type {
  PDFTemplate,
  PDFGenerationContext,
  HeaderSection,
  TextSection,
  SummarySection,
  TableSection,
  FooterSection,
  LabeledFieldSection,
  TextBlockSection,
  CheckboxFieldSection,
  BoxSection,
  DividerSection,
  CustomDataTableSection,
  SignatureImageSection,
} from '../../types';

export async function generatePDF(
  template: PDFTemplate,
  context: PDFGenerationContext
): Promise<void> {
  const doc = new jsPDF({
    orientation: template.page.orientation,
    format: template.page.format,
  });

  // Load Korean font for proper character rendering
  await loadKoreanFont(doc);

  let yPosition = template.page.margins.top;

  // Process each section
  for (const section of template.sections) {
    switch (section.type) {
      case 'header':
        yPosition = renderHeader(doc, section as HeaderSection, context, yPosition);
        break;
      case 'text':
        yPosition = renderText(doc, section as TextSection, context, yPosition);
        break;
      case 'summary':
        yPosition = renderSummary(doc, section as SummarySection, context, yPosition);
        break;
      case 'table':
        yPosition = await renderTable(doc, section as TableSection, context, yPosition);
        break;
      case 'customDataTable':
        // Check if table has absolute X or Y position
        const dataTable = section as CustomDataTableSection;
        if (dataTable.y !== undefined || dataTable.x !== undefined) {
          // Absolute positioned - use specified positions and don't update yPosition
          await renderCustomDataTable(doc, dataTable, context, dataTable.y ?? yPosition, dataTable.x);
        } else {
          // Flow mode - use current yPosition
          yPosition = await renderCustomDataTable(doc, dataTable, context, yPosition);
        }
        break;
      case 'footer': {
        renderFooter(doc, section as FooterSection, context);
        break;
      }
      // NEW: absolute positioned sections (don't affect yPosition)
      case 'labeledField':
        renderLabeledField(doc, section as LabeledFieldSection, context);
        break;
      case 'textBlock':
        renderTextBlock(doc, section as TextBlockSection, context);
        break;
      case 'checkbox':
        renderCheckbox(doc, section as CheckboxFieldSection, context);
        break;
      case 'box':
        renderBox(doc, section as BoxSection, context, { doc, context });
        break;
      // Page break
      case 'pageBreak':
        doc.addPage();
        yPosition = template.page.margins.top;
        break;
      // Spacer to advance Y position
      case 'spacer':
        yPosition += (section as any).height;
        break;
      // Divider line
      case 'divider':
        renderDivider(doc, section as DividerSection);
        break;
      // Signature image
      case 'signatureImage':
        renderSignatureImage(doc, section as SignatureImageSection, context);
        break;
    }
  }

  // Download PDF
  // Format: {donorName}_{YYYY-MM-DD}.pdf or report_{YYYY-MM-DD}.pdf
  const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD format
  const fileName = context.customFields?.donorName
    ? `${context.customFields.donorName}_${today}.pdf`
    : `report_${today}.pdf`;

  doc.save(fileName);
}

// Set text color from context (for custom fields only)
function setTextColor(doc: jsPDF, context: PDFGenerationContext): void {
  if (context.textColor) {
    const rgb = hexToRgb(context.textColor);
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
  }
}

// Reset to default color (black)
function resetTextColor(doc: jsPDF): void {
  doc.setTextColor(0, 0, 0);
}

// Variable substitution
function substituteVariables(text: string, context: PDFGenerationContext): string {
  let result = text
    .replace(/\{\{names\}\}/g, context.selectedNames.join(', '))
    .replace(/\{\{timestamp\}\}/g, new Date().toLocaleString())
    .replace(/\{\{rowCount\}\}/g, String(context.includedIndices.size))
    .replace(/\{\{sourceFiles\}\}/g, context.sourceFiles.join(', '))
    .replace(/\{\{sourceSheets\}\}/g, context.sourceSheets.join(', '))
    .replace(/\{\{pageNum\}\}/g, '')  // Placeholder for footer
    .replace(/\{\{totalPages\}\}/g, '');

  // Veranlagungszeitraum clause: omitted entirely when period is empty/unknown
  result = result.replace(/\{\{customFields\.assessmentPeriodClause\}\}/g,
    context.customFields?.assessmentPeriod
      ? ` für den letzten Veranlagungszeitraum ${context.customFields.assessmentPeriod}`
      : '');

  // Support customFields
  if (context.customFields) {
    for (const [key, value] of Object.entries(context.customFields)) {
      const regex = new RegExp(`\\{\\{customFields\\.${key}\\}\\}`, 'g');
      result = result.replace(regex, String(value));
    }
  }

  return result;
}

// Number to words conversion
function convertValue(value: unknown, toWords: boolean, capitalize?: string): string {
  if (!toWords || typeof value !== 'number') {
    return String(value ?? '');
  }

  const words = numberToWords.toWords(value);
  switch (capitalize) {
    case 'upper':
      return words.toUpperCase();
    case 'lower':
      return words.toLowerCase();
    case 'title':
      return words.split('-').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join('-');
    default:
      return words; // Keep default format
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result ? [
    parseInt(result[1], 16),
    parseInt(result[2], 16),
    parseInt(result[3], 16)
  ] : [0, 0, 0];
}

function renderHeader(
  doc: jsPDF,
  section: HeaderSection,
  context: PDFGenerationContext,
  startY: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  let yPosition = startY;

  const title = substituteVariables(section.title, context);
  doc.setFontSize(section.fontSize);
  resetTextColor(doc); // Always use default color for template text
  setFontForText(doc, title, true);

  let xPosition: number;
  switch (section.alignment) {
    case 'center':
      xPosition = pageWidth / 2;
      doc.text(title, xPosition, yPosition, { align: 'center' });
      break;
    case 'right':
      xPosition = pageWidth - doc.internal.pageSize.getWidth() / 2;
      doc.text(title, xPosition, yPosition, { align: 'right' });
      break;
    default: // left
      xPosition = 0;
      doc.text(title, xPosition + doc.internal.pageSize.getWidth() * 0.1, yPosition, { align: 'left' });
  }

  yPosition += section.fontSize * 0.5;

  if (section.subtitle) {
    const subtitle = substituteVariables(section.subtitle, context);
    doc.setFontSize(section.fontSize * 0.7);
    setFontForText(doc, subtitle, false);

    switch (section.alignment) {
      case 'center':
        doc.text(subtitle, pageWidth / 2, yPosition, { align: 'center' });
        break;
      case 'right':
        doc.text(subtitle, pageWidth - 10, yPosition, { align: 'right' });
        break;
      default: // left
        doc.text(subtitle, doc.internal.pageSize.getWidth() * 0.1, yPosition, { align: 'left' });
    }

    yPosition += section.fontSize * 0.5;
  }

  return yPosition + 10;
}

function renderText(
  doc: jsPDF,
  section: TextSection,
  context: PDFGenerationContext,
  startY: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const content = substituteVariables(section.content, context);

  doc.setFontSize(section.fontSize);
  resetTextColor(doc); // Always use default color for template text
  setFontForText(doc, content, false);

  let xPosition: number;
  switch (section.alignment) {
    case 'center':
      xPosition = pageWidth / 2;
      doc.text(content, xPosition, startY + section.margin.top, { align: 'center' });
      break;
    case 'right':
      xPosition = pageWidth - 10;
      doc.text(content, xPosition, startY + section.margin.top, { align: 'right' });
      break;
    default: // left
      doc.text(content, doc.internal.pageSize.getWidth() * 0.1, startY + section.margin.top, { align: 'left' });
  }

  return startY + section.margin.top + section.margin.bottom;
}

function renderSummary(
  doc: jsPDF,
  section: SummarySection,
  context: PDFGenerationContext,
  startY: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  let yPosition = startY;

  if (section.showRowCounts || section.showColumnTotals) {
    // Draw background
    const boxWidth = pageWidth * 0.8;
    const boxHeight = 15;
    const boxX = (pageWidth - boxWidth) / 2;

    doc.setFillColor(...hexToRgb(section.backgroundColor));
    doc.rect(boxX, yPosition, boxWidth, boxHeight, 'F');

    doc.setFontSize(section.fontSize);
    doc.setFont('helvetica', 'normal');

    let summaryText = '';
    if (section.showRowCounts) {
      summaryText = `Total Rows: ${context.includedIndices.size}`;
    }

    if (section.showColumnTotals && Object.keys(context.columnTotals).length > 0) {
      if (summaryText) summaryText += ' | ';
      const totalsText = Object.entries(context.columnTotals)
        .map(([col, total]) => `${col}: ${total}`)
        .join(', ');
      summaryText += `Totals: ${totalsText}`;
    }

    if (summaryText) {
      doc.text(summaryText, pageWidth / 2, yPosition + boxHeight / 2 + 2, { align: 'center' });
    }

    yPosition += boxHeight + 5;
  }

  return yPosition;
}

async function renderTable(
  doc: jsPDF,
  section: TableSection,
  context: PDFGenerationContext,
  startY: number
): Promise<number> {
  // Build table data
  const headers = context.visibleHeaders.map(h => h.label);

  const body = context.data
    .filter((_, idx) => context.includedIndices.has(idx))
    .map(row => {
      return context.visibleHeaders.map(header => {
        let value = row[header.id] ?? '';

        // Apply number-to-words conversion if configured
        if (section.columnConversions?.[header.label]?.toWords) {
          value = convertValue(
            value,
            true,
            section.columnConversions![header.label]!.capitalize
          );
        }

        return String(value);
      });
    });

  // Check if data contains Korean text
  const hasKorean = body.some(row =>
    row.some(cell => containsKorean(String(cell)))
  ) || headers.some(h => containsKorean(h));

  // Generate table
  autoTable(doc, {
    head: [headers],
    body: body,
    startY: startY,
    styles: {
      fontSize: section.options.fontSize,
      cellPadding: section.options.cellPadding,
      lineColor: hexToRgb(section.options.borderColor),
      lineWidth: section.options.borderWidth,
      font: hasKorean && isKoreanFontLoaded() ? 'NotoSansKR' : 'helvetica',
    },
    headStyles: {
      fillColor: hexToRgb(section.options.headerBackgroundColor),
      textColor: hexToRgb(section.options.headerTextColor),
      fontStyle: 'bold',
    },
    alternateRowStyles: section.options.alternateRowColors ? {
      fillColor: hexToRgb(section.options.alternateRowColor2),
    } : undefined,
  });

  return (doc as any).lastAutoTable.finalY + 10;
}

async function renderCustomDataTable(
  doc: jsPDF,
  section: CustomDataTableSection,
  context: PDFGenerationContext,
  startY: number,
  startX?: number  // Optional absolute X position
): Promise<number> {
  // Process body data with optional variable substitution
  const body = section.rows.map(row =>
    row.map(cell =>
      section.substituteVariables !== false
        ? substituteVariables(String(cell), context)
        : String(cell)
    )
  );

  // Check if data contains Korean text
  const hasKorean = body.some(row =>
    row.some(cell => containsKorean(String(cell)))
  ) || (section.headers && section.headers.some(h => containsKorean(h)));

  // Store original cell data for checking custom fields in willDrawCell
  const originalRows = section.rows;

  // Prepare column styles for per-column alignment
  const columnStyles: any = {};
  if (section.options.columnAlign) {
    section.options.columnAlign.forEach((align, index) => {
      columnStyles[index] = { cellWidth: 'wrap' };
      // Map align values to autoTable halign values
      const alignMap: Record<string, string> = {
        left: 'left',
        center: 'center',
        right: 'right',
        justify: 'justify',
      };
      columnStyles[index].halign = alignMap[align] || 'left';
    });
  }

  // Generate table
  // Build autoTable options
  const autoTableOptions: any = {
    head: section.options.showHeaders ? [section.headers] : undefined,
    body: body,
    startY: startY,
    styles: {
      fontSize: section.options.fontSize,
      cellPadding: section.options.cellPadding,
      lineColor: hexToRgb(section.options.borderColor),
      lineWidth: section.options.borderWidth,
      font: hasKorean && isKoreanFontLoaded() ? 'NotoSansKR' : 'helvetica',
      // Apply table-level alignment if no column-specific alignment
      halign: section.options.align ?? 'left',
    },
    columnStyles: Object.keys(columnStyles).length > 0 ? columnStyles : undefined,
    headStyles: section.options.showHeaders ? {
      fillColor: hexToRgb(section.options.headerBackgroundColor),
      textColor: hexToRgb(section.options.headerTextColor),
      fontStyle: 'bold',
    } : undefined,
    alternateRowStyles: section.options.alternateRowColors ? {
      fillColor: hexToRgb(section.options.alternateRowColor2),
    } : undefined,
    // Apply custom color to cells containing custom field values
    willDrawCell: (data: any) => {
      if (data.section === 'body' && context.textColor) {
        const rowIndex = data.row.index;
        const columnIndex = data.column.index;
        if (originalRows[rowIndex] && originalRows[rowIndex][columnIndex]) {
          const originalCell = String(originalRows[rowIndex][columnIndex]);
          // Check if this cell originally contained a custom field reference
          if (/\{\{customFields\./.test(originalCell)) {
            const rgb = hexToRgb(context.textColor);
            doc.setTextColor(rgb[0], rgb[1], rgb[2]);
          } else {
            doc.setTextColor(0, 0, 0);
          }
        }
      }
    },
  };

  // Add margin for absolute X positioning
  if (startX !== undefined) {
    autoTableOptions.margin = { left: startX, top: startY, right: 15, bottom: 15 };
  }

  autoTable(doc, autoTableOptions);

  return (doc as any).lastAutoTable.finalY + 10;
}

function renderLabeledField(
  doc: jsPDF,
  section: LabeledFieldSection,
  context: PDFGenerationContext
): void {
  const label = substituteVariables(section.label, context);
  const value = substituteVariables(section.value, context);
  const separator = section.separator ?? ': ';

  doc.setFontSize(section.labelFontSize ?? section.fontSize ?? 10);
  resetTextColor(doc);
  setFontForText(doc, label, section.boldLabel !== false);
  doc.text(label, section.x, section.y);

  const labelWidth = section.labelWidth ?? doc.getTextWidth(label + separator);
  const valueX = section.x + labelWidth;

  doc.setFontSize(section.fontSize ?? 10);

  // Apply custom color only if value contains custom fields
  const hasCustomFields = /\{\{customFields\./.test(section.value);
  if (hasCustomFields && context.textColor) {
    setTextColor(doc, context);
  } else {
    resetTextColor(doc);
  }

  setFontForText(doc, value, section.boldValue === true);
  doc.text(separator + value, valueX, section.y);

  // Reset back to black after
  resetTextColor(doc);
}

function renderTextBlock(
  doc: jsPDF,
  section: TextBlockSection,
  context: PDFGenerationContext
): void {
  const content = substituteVariables(section.content, context);
  doc.setFontSize(section.fontSize ?? 10);

  // Check if this text block contains custom fields (apply custom color only to those)
  const hasCustomFields = /\{\{customFields\./.test(section.content);
  if (hasCustomFields && context.textColor) {
    setTextColor(doc, context);
  } else {
    resetTextColor(doc);
  }

  setFontForText(doc, content, section.bold === true);

  const textOptions: any = { maxWidth: section.width };
  if (section.align === 'center') textOptions.align = 'center';
  else if (section.align === 'right') textOptions.align = 'right';
  else if (section.align === 'justify') textOptions.align = 'justify';
  else textOptions.align = 'left';

  doc.text(content, section.x, section.y, textOptions);

  // Reset back to black after rendering
  resetTextColor(doc);
}

function renderCheckbox(
  doc: jsPDF,
  section: CheckboxFieldSection,
  context: PDFGenerationContext
): void {
  const boxSize = section.boxSize ?? 10;
  const labelGap = section.labelGap ?? 5;  // Default gap of 5 units

  // Handle mutually exclusive checkboxes (grouped by group property)
  let checked: boolean;
  if (section.group && section.groupValue) {
    // For grouped checkboxes, compare the actual value with this checkbox's groupValue
    const actualValue = typeof section.checked === 'string'
      ? substituteVariables(section.checked, context)
      : String(section.checked);
    checked = actualValue === section.groupValue;
  } else {
    // Standard checkbox behavior: check if value equals 'true'
    checked = typeof section.checked === 'string'
      ? substituteVariables(section.checked, context) === 'true'
      : section.checked;
  }

  const label = substituteVariables(section.label, context);

  // Calculate available width for text (page width - right margin - checkbox position)
  const pageWidth = doc.internal.pageSize.getWidth();
  const maxTextWidth = pageWidth - 15 - (section.x + boxSize + labelGap);

  // Draw checkbox square
  doc.setDrawColor(0);
  doc.setLineWidth(0.5);
  doc.rect(section.x, section.y - boxSize/2, boxSize, boxSize);

  // Draw X if checked
  if (checked) {
    doc.line(section.x, section.y - boxSize/2, section.x + boxSize, section.y + boxSize/2);
    doc.line(section.x + boxSize, section.y - boxSize/2, section.x, section.y + boxSize/2);
  }

  // Draw label with text wrapping - always use default color (checkbox labels are template text)
  doc.setFontSize(section.fontSize ?? 10);
  resetTextColor(doc);
  setFontForText(doc, label, false);

  // Split text into lines that fit within maxTextWidth
  const lines = doc.splitTextToSize(label, maxTextWidth);

  // For multi-line text, the first line is at yPosition, subsequent lines are below
  // We need to use the checkbox y as the baseline for the first line
  const lineHeight = (section.fontSize ?? 10) * 0.4; // Line height factor

  // Draw all lines, first line aligned with checkbox, rest below
  lines.forEach((line: string, index: number) => {
    const lineY = section.y + (index * lineHeight);
    doc.text(line, section.x + boxSize + labelGap, lineY);
  });
}

function renderBox(
  doc: jsPDF,
  section: BoxSection,
  context: PDFGenerationContext,
  _generatorRef: { doc: jsPDF; context: PDFGenerationContext }
): void {
  // Draw box border and background
  if (section.backgroundColor) {
    doc.setFillColor(...hexToRgb(section.backgroundColor));
    doc.rect(section.x, section.y, section.width, section.height, 'F');
  }

  if (section.border !== false) {
    doc.setDrawColor(...hexToRgb(section.borderColor ?? '#000000'));
    doc.setLineWidth(section.borderWidth ?? 0.5);
    doc.rect(section.x, section.y, section.width, section.height);
  }

  // Render nested sections (positioned relative to box)
  // Nested section coordinates are offsets from box's x, y
  if (section.sections && section.sections.length > 0) {
    for (const nestedSection of section.sections) {
      // Get offset values (default to 0 if not present)
      const xOffset = (nestedSection as any).x ?? 0;
      const yOffset = (nestedSection as any).y ?? 0;

      // Adjust coordinates to be relative to box position
      const adjustedSection = {
        ...nestedSection,
        x: section.x + xOffset,
        y: section.y + yOffset,
      };

      // Render based on nested section type
      switch (adjustedSection.type) {
        case 'textBlock':
          renderTextBlock(doc, adjustedSection as TextBlockSection, context);
          break;
        case 'checkbox':
          renderCheckbox(doc, adjustedSection as CheckboxFieldSection, context);
          break;
        case 'labeledField':
          renderLabeledField(doc, adjustedSection as LabeledFieldSection, context);
          break;
        // Add more section types as needed
      }
    }
  }
}

function renderDivider(
  doc: jsPDF,
  section: DividerSection
): void {
  const color = section.color ?? '#000000';
  const lineWidth = section.lineWidth ?? 0.5;

  // Set color and line width
  doc.setDrawColor(...hexToRgb(color));
  doc.setLineWidth(lineWidth);

  // Draw the line from (x, y) to (x + width, y)
  if (section.style === 'dashed') {
    // Draw dashed line manually
    const dashLength = 3;
    const gapLength = 2;
    let currentX = section.x;
    const endX = section.x + section.width;

    while (currentX < endX) {
      const segmentEnd = Math.min(currentX + dashLength, endX);
      doc.line(currentX, section.y, segmentEnd, section.y);
      currentX = segmentEnd + gapLength;
    }
  } else {
    // Solid line (default)
    doc.line(section.x, section.y, section.x + section.width, section.y);
  }
}

function renderFooter(
  doc: jsPDF,
  section: FooterSection,
  context: PDFGenerationContext
): void {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(section.fontSize);
    doc.setFont('helvetica', 'normal');
    resetTextColor(doc); // Always use default color for template text

    const footerY = pageHeight - 10;

    if (section.left) {
      const leftText = substituteVariables(section.left, context);
      setFontForText(doc, leftText, false);
      doc.text(leftText, 10, footerY, { align: 'left' });
    }

    if (section.center) {
      let centerText = substituteVariables(section.center, context);
      centerText = centerText
        .replace(/\{\{pageNum\}\}/g, String(i))
        .replace(/\{\{totalPages\}\}/g, String(pageCount));
      setFontForText(doc, centerText, false);
      doc.text(centerText, doc.internal.pageSize.getWidth() / 2, footerY, { align: 'center' });
    }

    if (section.right) {
      const rightText = substituteVariables(section.right, context);
      setFontForText(doc, rightText, false);
      doc.text(rightText, doc.internal.pageSize.getWidth() - 10, footerY, { align: 'right' });
    }
  }
}

/**
 * Render signature image on PDF
 * @param doc - jsPDF instance
 * @param section - SignatureImageSection configuration
 * @param context - PDF generation context containing custom fields
 */
export function renderSignatureImage(
  doc: jsPDF,
  section: SignatureImageSection,
  context: PDFGenerationContext
): void {
  // Get image data from section or custom fields
  const fieldName = section.fieldName ?? 'signatureImage';
  let imageData = section.imageData ?? (context.customFields?.[fieldName] as string);

  // Handle variable substitution in imageData
  if (imageData && typeof imageData === 'string') {
    imageData = substituteVariables(imageData, context);
  }

  // Skip if no image data
  if (!imageData) {
    console.warn(`No image data found for signature field: ${fieldName}`);
    return;
  }

  try {
    // For Data URL, use empty string to let jsPDF auto-detect the format
    // Data URLs already contain the format prefix (e.g., "data:image/png;base64,")
    const format = imageData.startsWith('data:image/') ? '' : 'PNG';

    // Convert rotation angle from degrees to radians
    // jsPDF expects rotation in radians, positive = clockwise
    const rotationRadians = (section.rotation ?? 0) * (Math.PI / 180);

    // Add image to PDF at specified position with optional rotation
    // Note: PNG transparency support in jsPDF is limited
    // For better transparency, consider using images with white backgrounds
    doc.addImage(
      imageData,
      format,
      section.x,
      section.y,
      section.width ?? 50,
      section.height ?? 30,
      undefined,  // alias
      undefined,  // compression
      rotationRadians  // rotation in radians
    );
  } catch (error) {
    console.error(`Failed to render signature image for field ${fieldName}:`, error);
  }
}
