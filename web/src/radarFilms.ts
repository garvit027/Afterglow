export type RadarFilmId = 'doomsday' | 'dune' | 'ramayana' | 'king';

export interface FilmStill {
  src: string;
  alt: string;
}

export interface FilmTrailer {
  id: string;
  label: string;
  url: string;
}

export interface RadarFilm {
  id: RadarFilmId;
  title: string;
  tag: string;
  image: string;
  imageAlt: string;
  credit: string;
  officialUrl: string;
  synopsis: string;
  cast: readonly { name: string; role?: string }[];
  stills: readonly FilmStill[];
  trailer: FilmTrailer;
}

export const radarFilms: readonly RadarFilm[] = [
  {
    id: 'doomsday',
    title: 'Avengers: Doomsday',
    tag: 'Superhero',
    image: 'https://lumiere-a.akamaihd.net/v1/images/g_disneymovies_avengersdoomsday_dr_doom_6cc246af.jpeg?region=0,0,1300,730',
    imageAlt: 'Robert Downey Jr. as Doctor Doom in Marvel Studios’ Avengers: Doomsday',
    credit: 'Marvel Studios / Disney',
    officialUrl: 'https://movies.disney.com/avengers-doomsday',
    synopsis: 'Heroes from different worlds come together when Doctor Doom threatens their realities.',
    cast: [
      { name: 'Robert Downey Jr.', role: 'Doctor Doom' },
      { name: 'Chris Hemsworth', role: 'Thor' },
      { name: 'Channing Tatum', role: 'Gambit' },
      { name: 'Letitia Wright', role: 'Shuri' },
    ],
    stills: [
      { src: 'https://lumiere-a.akamaihd.net/v1/images/g_disneymovies_avengers_doomsday_1_9269927f.jpeg?region=0,0,1300,730', alt: 'The Avengers and Fantastic Four assemble' },
      { src: 'https://lumiere-a.akamaihd.net/v1/images/g_disneymovies_avengers_doomsday_12_917b0588.jpeg?region=0,0,1300,730', alt: 'Doctor Doom in the official Disney image gallery' },
    ],
    trailer: { id: 'Wb8Tq_HD4E8', label: 'Official final trailer', url: 'https://www.youtube.com/watch?v=Wb8Tq_HD4E8' },
  },
  {
    id: 'dune',
    title: 'Dune: Part Three',
    tag: 'Science fiction',
    image: 'https://i.ytimg.com/vi/uJqaGLmZpGo/maxresdefault.jpg',
    imageAlt: 'Zendaya as Chani in Warner Bros.’ Dune: Part Three trailer artwork',
    credit: 'Warner Bros. Pictures / Legendary Pictures',
    officialUrl: 'https://www.dunemovie.com/gallery/',
    synopsis: 'Years into his reign, Paul Atreides faces unrest across the Imperium and the return of Chani.',
    cast: [
      { name: 'Timothée Chalamet', role: 'Paul Atreides' },
      { name: 'Zendaya', role: 'Chani' },
      { name: 'Florence Pugh', role: 'Princess Irulan' },
      { name: 'Jason Momoa', role: 'Hayt' },
    ],
    stills: [
      { src: 'https://www.dunemovie.com/images/characters/art1.jpg', alt: 'Timothée Chalamet as Paul Atreides' },
      { src: 'https://www.dunemovie.com/images/characters/art2.jpg', alt: 'Zendaya as Chani' },
      { src: 'https://i.ytimg.com/vi/uJqaGLmZpGo/sd1.jpg', alt: 'Florence Pugh as Princess Irulan in the official trailer' },
    ],
    trailer: { id: 'uJqaGLmZpGo', label: 'Official final trailer', url: 'https://www.youtube.com/watch?v=uJqaGLmZpGo' },
  },
  {
    id: 'ramayana',
    title: 'Ramayana: Rise of a Legend',
    tag: 'Mythological epic',
    image: 'https://images.ctfassets.net/3sjsytt3tkv5/1pjKmQ8AuFxPAqe9zejvAG/ae76fd5b980216ea55a989dabf5c9d33/RAMA_02.png?fm=webp&q=80&w=1280',
    imageAlt: 'Ranbir Kapoor as Rama in a stone corridor',
    credit: 'Sony Pictures / Prime Focus Studios',
    officialUrl: 'https://ramayanariseofalegend.com/synopsis/',
    synopsis: 'Rama’s exile sets him on a collision course with Ravana in this retelling of the ancient epic.',
    cast: [
      { name: 'Ranbir Kapoor', role: 'Rama' },
      { name: 'Sai Pallavi', role: 'Sita' },
      { name: 'Yash', role: 'Ravana' },
    ],
    stills: [
      {
        src: 'https://images.ctfassets.net/3sjsytt3tkv5/2zluuqgHc54CStAnfuK08Z/1a382bd09cecdc84c67cdb5f6c9ed7ec/Website_Banner_new_thumbnail?fm=webp&q=80&w=1280',
        alt: 'Rama in Prime Focus Studios’ official trailer announcement art',
      },
      { src: 'https://ramayanariseofalegend.com/images/synopsis_poster.jpg', alt: 'Official Ramayana: Rise of a Legend poster' },
    ],
    trailer: { id: '1zip1rNaNYs', label: 'Official trailer', url: 'https://www.youtube.com/watch?v=1zip1rNaNYs' },
  },
  {
    id: 'king',
    title: 'King',
    tag: 'Action thriller',
    image: 'https://staticassets.redchillies.com/wp-content/uploads/2026/11/KingTop_1920-x-676-KING.jpg',
    imageAlt: 'Shah Rukh Khan in the official King artwork',
    credit: 'Red Chillies Entertainment / Marflix Pictures',
    officialUrl: 'https://www.redchillies.com/movies/king',
    synopsis: 'Siddharth Anand directs Shah Rukh Khan in this action thriller. The title reveal introduces Khan’s silver-haired lead.',
    cast: [{ name: 'Shah Rukh Khan', role: 'King' }],
    stills: [
      { src: 'https://staticassets.redchillies.com/wp-content/uploads/2025/11/996-x-400px-KING.jpg', alt: 'Shah Rukh Khan in Red Chillies Entertainment’s title reveal artwork' },
      { src: 'https://i.ytimg.com/vi/Uu2QK9Z9X5E/maxresdefault.jpg', alt: 'Official King title reveal thumbnail' },
    ],
    trailer: { id: 'Uu2QK9Z9X5E', label: 'Official title reveal', url: 'https://www.youtube.com/watch?v=Uu2QK9Z9X5E' },
  },
];
