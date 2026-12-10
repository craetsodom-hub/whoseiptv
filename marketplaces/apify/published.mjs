export const publishedDatasets = new Set(['events', 'broadcast-coverage', 'season-times'])

export function exportPublished(dataset, document, maxRecords) {
  if (dataset === 'season-times') {
    const { seasons, ...header } = document
    const count = seasons.reduce((sum, season) => sum + season.events.length, 0)
    if (count > maxRecords) throw new Error('Export exceeds maxRecords')
    return {
      metadata: { ...header, seasons: seasons.map(({ events, ...season }) => season) },
      rows: seasons.flatMap(season => season.events.map(event => ({ seasonId: season.id, ...event })))
    }
  }
  const { events, ...metadata } = document
  if (!Array.isArray(events)) throw new Error('Unexpected published feed')
  if (events.length > maxRecords) throw new Error('Export exceeds maxRecords')
  return { metadata, rows: events }
}
