export const arabicNumber = (maximumFractionDigits = 1) =>
  new Intl.NumberFormat('ar-SA', { numberingSystem: 'arab', useGrouping: false, maximumFractionDigits })
export const localizeDigits = (value: string) =>
  value.replace(/(?<=[\d٠-٩])[٬,](?=[\d٠-٩]{3}(?![\d٠-٩]))/g, '')
    .replace(/(?<=\d)\.(?=\d)/g, '٫').replace(/\d/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)])
