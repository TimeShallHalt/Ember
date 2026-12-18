import type { ProviderId } from 'common/types/ember'
import type details from './details.json'

export interface Title {
  id: keyof typeof details
  provider: ProviderId
  title: string
  tagline: string
  overview?: string
  genres: string[]
  sizeGB: number
  priceCents?: number
  discount?: number
  featured?: boolean
  trending?: boolean
  owned?: boolean
  played?: { minutes: number; hoursAgo: number }
  favorite?: boolean
  collection?: string
  update?: boolean
  textTitle?: boolean
}

// These are presentation fixtures. Pricing and ownership never come from live accounts.
export const catalog: Title[] = [
  {
    id: '1145350',
    provider: 'epic',
    title: 'Hades II',
    tagline:
      'Wield the powers of the gods and the magic of the moon to hunt down Chronos, the Titan of Time.',
    overview:
      'The House of Hades has fallen. As Melinoë, Princess of the Underworld, step through the gates of the Crossroads each night to find the family you never knew. The paths through Erebus change with every visit. Choose a weapon, draw a hand of Arcana cards and decide which gods to trust when the next door opens.\n\nBack at camp, brew spells with Hecate, plant the seeds you gathered and spend time with the shades who call the Crossroads home. A failed attempt can reveal a new incantation, a familiar or a reason to take a different road tomorrow.',
    genres: ['Action', 'Roguelike'],
    sizeGB: 10.4,
    priceCents: 2999,
    featured: true,
    trending: true,
    played: { minutes: 1864, hoursAgo: 22 },
    favorite: true,
    collection: 'After hours'
  },
  {
    id: '1091500',
    provider: 'gog',
    title: 'Cyberpunk 2077',
    tagline:
      'Take a job in Night City, steal a prototype and share your mind with a rocker who died fifty years ago.',
    overview:
      'A heist gone wrong leaves V with a stolen chip and a second voice in their head. Track down the people who built the Relic before it rewrites your memories. Take contracts from local fixers, trade favors with old friends and decide who gets a second chance.\n\nTackle a job from across the street with a hacked security camera, race in on a bike or slip through a service entrance. The city changes with the people you choose to help.',
    genres: ['RPG', 'Open world'],
    sizeGB: 82.3,
    priceCents: 5999,
    discount: 60,
    featured: true
  },
  {
    id: '1551360',
    provider: 'steam',
    title: 'Forza Horizon 5',
    tagline:
      'Race from the streets of Guanajuato to the summit of a volcano at the Horizon Festival in Mexico.',
    overview:
      'Build a garage of classic rally cars, off-road trucks and modern supercars. Chase storms through the desert, mark a route through the jungle and race your friends along the coast. Each season brings new weather, challenges and rewards to the festival.',
    genres: ['Racing', 'Open world'],
    sizeGB: 135.1,
    featured: true,
    textTitle: true,
    played: { minutes: 4350, hoursAgo: 2 },
    favorite: true,
    collection: 'Open worlds'
  },
  {
    id: '1151640',
    provider: 'epic',
    title: 'Horizon Zero Dawn',
    tagline:
      'Track towering machines and uncover the truth behind the ruins of the old world as hunter Aloy.',
    genres: ['Adventure', 'Action RPG'],
    sizeGB: 72.6,
    priceCents: 4999,
    discount: 75,
    featured: true
  },
  {
    id: '1030300',
    provider: 'gog',
    title: 'Hollow Knight: Silksong',
    tagline:
      'Guide Hornet from the depths of Pharloom to its citadel, one thread and one daring leap at a time.',
    genres: ['Metroidvania', 'Platformer'],
    sizeGB: 7.9,
    priceCents: 1999,
    featured: true,
    trending: true,
    played: { minutes: 568, hoursAgo: 9 },
    favorite: true,
    collection: 'Indie picks'
  },
  {
    id: '1174180',
    provider: 'epic',
    title: 'Red Dead Redemption 2',
    tagline:
      'Keep your outlaw family together on a journey across a rapidly changing American frontier.',
    genres: ['Western', 'Open world'],
    sizeGB: 119.4,
    priceCents: 5999,
    played: { minutes: 6622, hoursAgo: 3 },
    collection: 'Open worlds'
  },
  {
    id: '1245620',
    provider: 'steam',
    title: 'Elden Ring',
    tagline:
      'Ride through the Lands Between in search of the fragments of a broken order.',
    genres: ['Action RPG', 'Fantasy'],
    sizeGB: 65.4,
    played: { minutes: 7836, hoursAgo: 6 },
    favorite: true,
    collection: 'Open worlds'
  },
  {
    id: '1903340',
    provider: 'epic',
    title: 'Clair Obscur: Expedition 33',
    tagline:
      'Join the last voyage of a group marked for death and confront the Paintress before the year ends.',
    genres: ['RPG', 'Turn-based'],
    sizeGB: 55.9,
    priceCents: 4999,
    owned: true,
    trending: true
  },
  {
    id: '2420110',
    provider: 'epic',
    title: 'Horizon Forbidden West',
    tagline:
      'Follow a spreading blight west across deserts and drowned cities in search of an old ally.',
    genres: ['Adventure', 'Open world'],
    sizeGB: 122.5,
    priceCents: 5999,
    trending: true
  },
  {
    id: '1817070',
    provider: 'epic',
    title: 'Marvel’s Spider-Man Remastered',
    tagline:
      'Swing across Manhattan as Peter Parker and untangle a conspiracy that reaches into his closest circle.',
    genres: ['Action', 'Adventure'],
    sizeGB: 75.1,
    priceCents: 5999,
    discount: 50
  },
  {
    id: '292030',
    provider: 'gog',
    title: 'The Witcher 3: Wild Hunt',
    tagline:
      'Take a monster contract, follow a trail through the marshes and find Ciri before the Wild Hunt does.',
    genres: ['RPG', 'Open world'],
    sizeGB: 56.7,
    priceCents: 3999,
    played: { minutes: 8352, hoursAgo: 73 },
    update: true,
    textTitle: true,
    collection: 'Open worlds'
  },
  {
    id: '1086940',
    provider: 'gog',
    title: 'Baldur’s Gate 3',
    tagline:
      'Gather companions with dangerous secrets and decide the fate of a city on the Sword Coast.',
    genres: ['RPG', 'Strategy'],
    sizeGB: 145.9,
    priceCents: 5999,
    owned: true,
    trending: true
  },
  {
    id: '814380',
    provider: 'steam',
    title: 'Sekiro: Shadows Die Twice',
    tagline:
      'Learn the rhythm of the blade to protect the heir of a fallen clan.',
    genres: ['Action', 'Adventure'],
    sizeGB: 14.8,
    owned: true
  },
  {
    id: '2050650',
    provider: 'steam',
    title: 'Resident Evil 4',
    tagline:
      'A rescue mission draws Leon Kennedy into an isolated village where the locals share a chilling secret.',
    genres: ['Survival horror', 'Action'],
    sizeGB: 67.3,
    owned: true
  },
  {
    id: '275850',
    provider: 'gog',
    title: 'No Man’s Sky',
    tagline:
      'Repair your ship, leave the atmosphere and chart a course between stars that no one has visited.',
    genres: ['Exploration', 'Sci-fi'],
    sizeGB: 19.2,
    priceCents: 5999,
    discount: 60
  },
  {
    id: '1593500',
    provider: 'epic',
    title: 'God of War',
    tagline:
      'Carry a promise to the highest peak in the Norse realms on a journey with your son.',
    genres: ['Action', 'Mythology'],
    sizeGB: 64.6,
    priceCents: 4999,
    discount: 65
  },
  {
    id: '2215430',
    provider: 'epic',
    title: 'Ghost of Tsushima',
    tagline:
      'Follow the wind across Tsushima and forge a new way to defend your island.',
    genres: ['Action', 'Open world'],
    sizeGB: 70.8,
    priceCents: 5999,
    owned: true,
    textTitle: true,
    trending: true
  },
  {
    id: '870780',
    provider: 'amazon',
    title: 'Control',
    tagline:
      'Explore a shifting government building where everyday objects can bend the laws of physics.',
    genres: ['Action', 'Mystery'],
    sizeGB: 42.3,
    played: { minutes: 910, hoursAgo: 42 },
    update: true,
    collection: 'After hours'
  },
  {
    id: '632470',
    provider: 'gog',
    title: 'Disco Elysium',
    tagline:
      'Solve a murder in Revachol with a borrowed notebook, a patient partner and twenty-four opinions in your head.',
    genres: ['RPG', 'Detective'],
    sizeGB: 19.9,
    priceCents: 3999,
    discount: 75
  },
  {
    id: '367520',
    provider: 'humble',
    title: 'Hollow Knight',
    tagline:
      'Descend beneath Dirtmouth to map the abandoned tunnels and forgotten kingdoms of Hallownest.',
    genres: ['Metroidvania', 'Adventure'],
    sizeGB: 8.4,
    owned: true,
    collection: 'Indie picks'
  },
  {
    id: '1850570',
    provider: 'epic',
    title: 'Death Stranding Director’s Cut',
    tagline:
      'Plan deliveries across a fractured landscape and reconnect isolated settlements to the outside world.',
    genres: ['Adventure', 'Sci-fi'],
    sizeGB: 72.9,
    priceCents: 3999,
    discount: 50
  },
  {
    id: '22380',
    provider: 'amazon',
    title: 'Fallout: New Vegas',
    tagline:
      'Track a stolen package across the Mojave and choose who controls the lights of the Strip.',
    genres: ['RPG', 'Open world'],
    sizeGB: 10.1,
    owned: true
  },
  {
    id: '203160',
    provider: 'amazon',
    title: 'Tomb Raider',
    tagline:
      'A shipwreck forces a young archaeologist to improvise her way out of an island full of ruins.',
    genres: ['Adventure', 'Survival'],
    sizeGB: 11.4,
    owned: true
  },
  {
    id: '504230',
    provider: 'itchio',
    title: 'Celeste',
    tagline:
      'Help Madeline cross the last stretch of a mountain that reflects her fears back at her.',
    genres: ['Platformer', 'Indie'],
    sizeGB: 1.2,
    owned: true,
    favorite: true,
    collection: 'Indie picks'
  },
  {
    id: '1055540',
    provider: 'itchio',
    title: 'A Short Hike',
    tagline:
      'Climb, glide and take the scenic route to the only phone signal on Hawk Peak.',
    genres: ['Adventure', 'Exploration'],
    sizeGB: 0.34,
    owned: true,
    collection: 'Indie picks'
  },
  {
    id: '268910',
    provider: 'humble',
    title: 'Cuphead',
    tagline:
      'Settle a disastrous wager in a series of hand-drawn battles across the Inkwell Isles.',
    genres: ['Platformer', 'Action'],
    sizeGB: 4.2,
    owned: true
  },
  {
    id: '413150',
    provider: 'local',
    title: 'Stardew Valley',
    tagline:
      'Turn an overgrown field into a working farm and get to know the people of Pelican Town.',
    genres: ['Simulation', 'Farming'],
    sizeGB: 0.65,
    played: { minutes: 11564, hoursAgo: 12 },
    collection: 'After hours'
  },
  {
    id: '590380',
    provider: 'humble',
    title: 'Into the Breach',
    tagline:
      'Command a squad of mechs and use enemy attacks against them to save the last human cities.',
    genres: ['Strategy', 'Turn-based'],
    sizeGB: 0.58,
    owned: true
  },
  {
    id: '653530',
    provider: 'local',
    title: 'Return of the Obra Dinn',
    tagline:
      'Match sixty names to the faces and fates aboard an abandoned merchant ship.',
    genres: ['Mystery', 'Puzzle'],
    sizeGB: 1.5,
    played: { minutes: 249, hoursAgo: 177 },
    collection: 'Indie picks'
  },
  {
    id: '753640',
    provider: 'epic',
    title: 'Outer Wilds',
    tagline:
      'Launch a wooden spacecraft and piece together the history of a solar system trapped in time.',
    genres: ['Exploration', 'Puzzle'],
    sizeGB: 10.6,
    priceCents: 2499,
    discount: 40
  },
  {
    id: '1145360',
    provider: 'epic',
    title: 'Hades',
    tagline:
      'Fight through the chambers of the Underworld with help from an extended family of Olympians.',
    genres: ['Action', 'Roguelike'],
    sizeGB: 13.2,
    priceCents: 2499,
    owned: true
  },
  {
    id: '2138710',
    provider: 'epic',
    title: 'Sifu',
    tagline:
      'Chase five martial artists across the city and trade years of your life for another chance.',
    genres: ['Action', 'Fighting'],
    sizeGB: 22.3,
    priceCents: 3999,
    discount: 60
  },
  {
    id: '2358720',
    provider: 'epic',
    title: 'Black Myth: Wukong',
    tagline:
      'Carry the staff of the Destined One through the mountains and temples of Journey to the West.',
    genres: ['Action RPG', 'Mythology'],
    sizeGB: 130.2,
    priceCents: 5999,
    trending: true
  },
  {
    id: '1868140',
    provider: 'steam',
    title: 'Dave the Diver',
    tagline:
      'Explore an ever-changing reef by day and turn the evening catch into a sushi menu.',
    genres: ['Adventure', 'Management'],
    sizeGB: 3.2,
    played: { minutes: 370, hoursAgo: 55 },
    collection: 'After hours'
  }
]
