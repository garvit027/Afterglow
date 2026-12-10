export const radarFilms = [
  {
    id: 'doomsday',
    title: 'Avengers: Doomsday',
    tag: 'Superhero',
    image: '/images/radar-doomsday.webp',
    officialUrl: 'https://movies.disney.com/avengers-doomsday',
  },
  {
    id: 'dune',
    title: 'Dune: Part Three',
    tag: 'Science fiction',
    image: '/images/radar-dune.webp',
    officialUrl: 'https://www.legendary.com/film/dune-part-three/',
  },
  {
    id: 'ramayana',
    title: 'Ramayana: Rise of a Legend',
    tag: 'Mythological epic',
    image: '/images/radar-ramayana.webp',
    officialUrl: 'https://ramayanariseofalegend.com/synopsis/',
  },
  {
    id: 'king',
    title: 'King',
    tag: 'Shah Rukh Khan',
    image: '/images/radar-king.webp',
    officialUrl: 'https://www.redchillies.com/movies/king',
  },
] as const;

export type RadarFilmId = (typeof radarFilms)[number]['id'];
