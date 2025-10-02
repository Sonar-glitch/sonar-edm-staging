// QA: Matching Criteria Endpoint
// GET /api/qa/matching-criteria
// Returns the currently deployed event matching criteria derived from computeFallbackScoreDetailed.

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const criteria = {
      version: new Date().toISOString().slice(0, 10),
      base: 35,
      hardCapDefault: 96,
      finalClamp: 'round(score) then clamp to [10, hardCap]',
      musicSignals: {
        musicSignal: 20,
        venueTypeBonus: 6,
        nonMusicPenalty: -20
      },
      edmDetection: {
        providerHints: ['edmtrain', 'residentadvisor', 'ra.co'],
        edmKeywordsSpecific: ['house','techno','trance','dubstep','drum & bass','dnb','bass','rave','electro','progressive','progressive house','hardstyle','psytrance','tech house','deep house'],
        edmKeywordsGeneric: ['edm','electronic','dance'],
        nonEdmKeywords: ['rock','indie','pop','r&b','hip hop','hip-hop','country','jazz','classical','folk','blues','metal','reggae','world','bollywood','indian','pakistani','desi','sufi','qawwali','bhangra','punjabi','hindi','urdu','latin','alternative','singer-songwriter','punk','emo','grunge','soul','funk','gospel'],
        edmArtistAliases: ['marsh','lane 8','spencer brown','grum','above & beyond','ilan bluestone','jody wisternoff','yotto','ben böhmer','ben bohmer','deadmau5','eric prydz','armin van buuren','tiesto','martin garrix','hardwell','nina kraviz','charlotte de witte','amelie lens','adam beyer','enrico sangiuliano','uz','seven lions','kaskade','swedish house mafia','zeds dead','excision','illeniun','illenium','gareth emery','cosmic gate','boris brejcha','claptone','markus schulz','paul kalkbrenner','john digweed','sasha','gorgon city','fisher','chris lake']
      },
      components: {
        genres: { perItem: 3, max: 15 },
        artists: { perItem: 4, max: 15 },
        timing: { within7d: 7, within8to30d: 4, beyond30d: 2 },
        prefGenreOverlap: { perItem: 4, max: 10 },
        preferredVenues: 6,
        recentGenreUps: { perItem: 4, max: 8 },
        savedEvent: 15
      },
      preferenceLogic: {
        whenUserDisallowsNonEdm: {
          nonEdmPenalty: -30,
          nonEdmCap: 52,
          mixedGenrePenalty: -12,
          mixedGenreCap: 85,
          unknownMinorPenalty: -5,
          unknownGenreCap: 58,
          edmPreferenceBoost: { mixed: 2, pureEdm: 6 }
        },
        whenUserAllowsNonEdm: {
          softCapNonEdmHigh: { thresholdScore: 65, cap: 70 }
        }
      },
      structuralPenaltiesAndSafeguards: {
        sparseMetadataPenalty: -10,
        safetyCapNonEdmNoMusicSignals: 57
      },
      venueTypeWeights: {
        description: 'If user provides venueTypeWeights, we add/subtract up to ~10 scaled by confidence; strong negative can add cap-venue-mismatch:65',
        mismatchCap: 65
      },
      classificationReasons: ['edm-genre','text-edm','music-hint','known-provider','non-edm-genre','non-music-text','venue:<type>']
    };

    return res.status(200).json(criteria);
  } catch (e) {
    return res.status(500).json({ error: 'CRITERIA_FETCH_FAILED', message: e?.message || String(e) });
  }
}
