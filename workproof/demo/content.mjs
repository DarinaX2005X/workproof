// Fictional people, jobs and projects for the local demo. Nobody here exists.
const text = strings => strings.raw[0].trim().replace(/[ \t]*\n[ \t]*/g,'\n').replace(/([^\n])\n(?!\n)/g,'$1 ').replace(/\n{2,} */g,'\n\n');

export const people = {
  fennel:{alias:'Fennel Press',role:'Small publisher',avatar:'linn',visible:false,skills:['Publishing'],zns:'',
    bio:'We publish seed catalogues, garden calendars and two slow magazines about growing food in small spaces.'},
  harbor:{alias:'Harbor Radio',role:'Community radio station',avatar:'roan',visible:false,skills:['Audio'],zns:'',
    bio:'A volunteer station on the coast. Weekly programmes about weather, boats and local music.'},
  juniper:{alias:'Juniper Row',role:'Tea and spice shop',avatar:'noa',visible:false,skills:['Retail'],zns:'',
    bio:'We blend tea in small batches and sell it online and at two markets. Looking for people to work with more than once.'},
  mika:{alias:'Mika Sol',role:'Illustrator',avatar:'mika',visible:true,skills:['Illustration','Botanical drawing','Print','Packaging'],zns:'mikasol.zcash',
    bio:'I draw plants, food and small everyday objects for publishers, labels and packaging. I work in ink and gouache, then clean everything up for print. Most of my clients come back with a second job, and I like it best when a set grows over a few seasons. I answer messages in the morning, European time.'},
  tai:{alias:'Tai Moreno',role:'Photographer and retoucher',avatar:'photo',visible:true,skills:['Product photography','Retouching','Illustration'],zns:'taimoreno.zcash',
    bio:'Still life and product photography from a small studio with a north window. I shoot on a neutral background or build a simple scene, deliver retouched files in print and web sizes, and keep the raw files for a year in case you need another crop.'},
  noa:{alias:'Noa Kestrel',role:'Graphic designer',avatar:'ari',visible:true,skills:['Layout','Packaging','Illustration'],zns:'',
    bio:'I design labels, booklets and signs for small businesses. I started freelancing this year after eight years in a print shop, so I know what survives a press and what does not.'}
};

const catalogue = text`
  We are putting together the spring seed catalogue and need twelve ink drawings of vegetables and herbs, plus one larger
  drawing for the opening spread. The catalogue is printed in two colours on uncoated paper, so the drawings have to hold up
  without fine grey washes. Think of old field guides, but a little warmer and less strict.

  The twelve plants are broad bean, pea, radish, beetroot, chard, lettuce, courgette, tomato, dill, coriander, parsley and
  nasturtium. Each one should show the plant as a gardener meets it, with leaves and at least one edible part. We do not need
  a botanical cross-section. Where a variety has an unusual shape or pattern, we will send photographs from our own beds and a
  short note about what makes it different.

  The opening spread shows a kitchen table in March with seed packets, a pencil, a saucer of soaking beans and a window with
  bad weather behind it. Please leave a calm area in the upper left, roughly a third of the spread, where the introduction
  will sit.

  We would like to see rough pencil layouts for all thirteen drawings first, on one or two sheets, so we can check the rhythm
  of the pages together. After that you can finish the drawings in any order. One round of corrections for each drawing is
  enough for us, and we try to send all our notes at once.

  Final files are black line art at 1200 dpi with a separate layer for the second colour, named by plant. We will do the
  layout ourselves. We keep the right to use the drawings in the catalogue, on seed packets and on our website for three
  years. You keep the originals and can show the work in your portfolio from the first of March.

  If you have drawn plants before, please include two or three examples. If you have not, tell us how you would approach the
  first page. A clear way of working matters more to us than a long client list.`;

const market = text`
  Twice a year we run a stand at the plant market in the old tram depot, and this time we want a poster that people can also
  take home. It should work at two sizes, A2 for shop windows and A4 as a folded handout with the programme on the back.

  The subject is simple. A crowded table of young plants seen from above, with hands reaching in from several sides. We want
  it to feel busy and friendly, with a few details that reward a second look, such as a label with a spelling mistake
  or a snail nobody has noticed yet. Please avoid faces, flags and anything that looks like a brand.

  The poster is printed in three spot colours on a risograph, which means flat areas, generous overlaps and no thin white
  text on a dark ground. You will have the printer’s guide and a set of sample prints before you start. Small shifts between
  the colours are part of the charm, so plan for a millimetre of movement.

  All the text stays in one block. We will give you the date, the address, the opening hours and one line about tram
  connections. The hand-drawn title is yours to design. We also need the poster without any text, because the market uses the
  same picture for the sign at the entrance.

  We would like two quick ideas in the first week, one developed sketch in the second and the separated files in the third.
  Our team meets on Tuesdays, so comments come on Wednesday morning. If something in the plan does not fit how you work, say
  so early and we will move the dates.

  We print six hundred of the small version and forty of the large one, and you will get five of each.`;

const schedule = text`
  Our listeners ask for the programme schedule on paper, and the sheet we have now is a spreadsheet somebody printed in 2019.
  We need a clear single page that can hang on a kitchen wall for three months, with the weekly schedule, the frequency, the
  phone number of the studio and a small drawing for each of the nine regular shows.

  The drawings carry the page. People recognise shows by mood more than by title, so the night programme about shipping
  forecasts should look nothing like the Saturday morning quiz. They will be printed about three centimetres wide in one dark
  blue, so they have to be simple, and a person who sees badly should still be able to tell them apart.

  We will send you an hour of audio and a short description from each presenter. Please do not use microphones, headphones or
  sound waves. Every radio station uses them and they say nothing about what we actually broadcast.

  The deliverables are nine drawings as vector files, the finished A3 page as a print-ready PDF and an editable version that a
  volunteer can update when a show changes its time. The fonts need to be free to use.

  We are volunteers, so answers sometimes take two days. In return nobody here will ask you to make the logo bigger. If this
  goes well we have a second job in spring, a set of stickers for the fundraising week.

  Please plan one evening to show us the rough drawings by video, because the presenters want to see them together and some of
  them have strong feelings about their show. After that meeting one person collects all the comments and sends you a single
  list. We print four hundred sheets at a shop around the corner, and the first one goes on the wall of the studio.`;

const labels = text`
  We sell eleven blends of tea and nine spice mixes, and the labels were made by four different people over six years. We want
  one family of labels that still lets a customer find their blend on a crowded shelf from two metres away.

  For each of the twenty products we need a label for a round tin, 76 millimetres across, and a strip label for a paper bag.
  The name of the blend comes first, then three words about the taste, then the small print that the law asks for. That last
  part changes often, so it has to be real text in a template we can edit without breaking the design.

  We are looking for a system of drawings or patterns where every blend gets its own picture, and where the twenty-first
  blend can be added next year without starting over. The current best-seller has a juniper branch on it that regular
  customers love. It can be redrawn, but it should stay recognisable.

  The labels are printed digitally on matt paper, four colours and no foil. Tins are handled a lot, so dark solid areas at the
  edge will show scratches. Our printer is happy to run a test sheet before we decide, and we will pay for that separately.

  Please start with three blends, a light one, a smoky one and a spice mix. We will put the printed samples on the shelf in
  the shop for a week, listen to what people say and then agree on changes before you draw the other seventeen. In your
  proposal, tell us which of your earlier jobs is closest to this and whether that client came back. We would like to work
  with the same person again for the autumn blends and the winter gift box.

  We answer questions on weekdays until four in the afternoon.`;

const photos = text`
  We are moving the shop to a new website and need consistent photographs of thirty products. Twenty are round tins, seven are
  paper bags and three are gift boxes. At the moment half of them were taken on a phone next to a kettle.

  Each product needs one straight front view on a plain warm grey background and one view from above with the lid off, so
  people can see the tea or the spice itself. For six best-sellers we would also like a small scene with a cup, a spoon or
  a cutting board. Nothing too styled. It should look like a table where somebody is about to make tea.

  The front views have to match each other closely, because they sit next to each other in a grid. Same camera height, same
  shadow, same size in the frame. Colour matters a lot with tea, so please include a grey card in the first frame of every set
  and keep the green blends green.

  We will send you two of every product, and you can keep or drink whatever survives. Please do not open the gift boxes marked
  with a red dot, because we need to sell those afterwards. Return shipping is on us.

  We need web files with a long side of 2400 pixels and print files for the six scenes. File names should match the product
  codes on the packing list. One round of retouching notes is included, and anything beyond that we will agree on and pay for
  separately. A short test with three products before the full set would make both of us more comfortable.

  The new website opens in the second week of February, so we need the front views first and the scenes a week later. If you
  can only do one of the two parts, tell us which one. We would still like to hear from you.`;

const booklet = text`
  Every December we send our subscribers a small booklet instead of a card. This year it is a collection of twelve short
  texts about waiting, one for each month, written by people who grow things. The texts are finished and edited. We need
  someone to turn them into a booklet of thirty-two pages that fits a normal letter.

  The format is A6, stapled, printed in one colour on cream paper with a heavier cover. The longest text has 640 words and the
  shortest has 90, so the layout needs a way to let the short ones breathe without looking unfinished. We have no pictures and
  do not want stock ornaments. If you think the pages need something, suggest it with type, rules and white space.

  We care about good line breaks, real small capitals and page numbers in a place where a thumb does not cover them. Two of the
  authors write in Portuguese and one in Polish, with the English translation on the facing page, so the typeface has to cover
  those languages properly.

  Please send two sample spreads first, one with the longest text and one with a bilingual pair. Once we agree on those, the
  rest should be quick. We proofread on paper, so plan three days for the post in each direction.

  The final delivery is a PDF for the printer with three millimetres of bleed and the working file for our archive. The print
  run is 1,400 copies, and you will get twenty of them.

  The envelopes are already printed, so the date cannot move. The booklet has to reach the printer by the tenth of December. If
  something goes wrong on our side, we will cut the two texts that can wait for next year and not your time. Please keep a note
  of the fonts and their licences, because we want to make a second volume with the same look.`;

const cover = text`
  The programme about winter storms runs for eight weeks and needs one cover picture for the website, the podcast feed and a
  printed postcard. We want a photograph of real things on a table, a tide table, a flask, wet gloves and a lamp, lit as if
  the power has just gone out. No stock pictures and no people. The square crop has to work at the size of a thumbnail, so
  please keep one clear shape in the middle. We need the square file, a wide file for the website and a print file with
  space on the left for the title.`;

export const projects = {
  mika:[
    {title:'A year of windowsill plants',image:'windowsill.png',visible:true,description:text`
      This is a personal series I drew over one year, one plant a week, always on the same windowsill and always in the hour
      after breakfast. It started as an exercise. I wanted to get faster at deciding what to leave out, and a plant that will
      look different tomorrow is a good reason to decide today.

      The rules were simple. One sheet, one hour, ink first and colour only if there was time left. I did not correct anything
      the next day. About a third of the drawings are bad in an interesting way, and I kept those too, because the series is
      more honest with them. By the autumn the lines were calmer and I had stopped outlining every leaf.

      A few things surprised me. The plants I thought were boring, like the leek in a glass of water, turned out to be the ones
      people ask about. The complicated ones with a lot of flowers look impressive for a second and then say very little. I now
      start client work by looking for the leek in the brief.

      The drawings are made with a dip pen on smooth cotton paper, with gouache for the colour. I scanned them flat and cleaned
      only the dust, so you can still see where the pen ran dry. For print I separate the line from the colour by hand. It
      takes longer than a filter, but the edges stay alive and a two-colour press prints them without grey fringes.

      I have used parts of this series as a starting point for seed packets, a calendar and the pattern inside a tea box. If
      you have a project about plants or food and are not sure about the style, this is a good page to point at and say more
      like this one, or less like that one. I find that conversation much more useful than a mood board.

      The whole set has fifty-two sheets. The picture here shows one corner of the windowsill in June, which was the week when
      everything tried to grow in front of everything else.`},
    {title:'Soup, explained slowly',image:'',visible:true,description:text`
      A small illustrated recipe I made for myself before I started taking on packaging work. It is one recipe for bean soup
      spread over sixteen pages, with a drawing for every step, including the ones that cookbooks skip. There is a page for
      waiting. There is a page for noticing that you have no bay leaf, and a page for deciding that it does not matter.

      I wanted to find out how much text a picture can replace. The first version had a full recipe next to the drawings, and
      people read the text and ignored the pictures. In the second version I removed every sentence that a drawing could carry.
      What was left was a list of amounts and four short notes, and suddenly the order of the pictures became the hard part.

      I tested it on six friends who do not cook. Two of them put the beans in too early, because I had drawn the pot before the
      soaking bowl. One thought the onion was an apple. I redrew those pages, moved the timing into the corner of each spread
      and added a small clock that only changes when something actually happens.

      The booklet is drawn in soft pencil and printed in brown on recycled paper. I folded and stapled a hundred copies at the
      kitchen table, which is also where most of the drawings were made. I sold sixty of them at a small print fair and gave
      the rest away with a jar of beans.

      It is the project I show when somebody needs instructions that people will really follow, such as how to brew a tea, how to
      assemble a shelf or how to look after a plant. The style can change completely. What I take with me is the method. Draw
      it, hand it to somebody who has never done it, watch quietly, and then fix the page where they stopped.`}
  ],
  tai:[
    {title:'Light from one window',image:'window-light.jpg',visible:true,description:text`
      I photograph most products with one window, one white card and a lot of patience. This series shows the same three objects,
      a bowl, a bottle and a folded cloth, over a single winter day from eight in the morning until four in the afternoon.

      I made it because clients often ask for natural light without knowing which one they mean. Morning light at my window is
      blue and long and makes ceramics look cold and precise. Around noon it is flat and honest, good for labels that need to be
      read. The last hour is warm and a bit dramatic, and it is the one everybody points at first. It is also the one that makes
      a green tea look brown.

      Every frame has the same exposure, the same lens and the same position of the tripod, so the only thing that changes is the
      light. I placed a grey card next to the objects in the first and the last frame. The colours on this page are corrected to
      that card and not to my taste, which is how I would deliver product pictures to you.

      When we work together, I send you three frames from this series and ask which one feels like your shop. That answer decides
      the time of day for the shoot, the side of the shadow and how much I retouch later. It saves a whole round of comments,
      because we talk about a picture we can both see and not about words like fresh or premium.

      The retouching is light. I remove dust, straighten labels and even out the background. I do not change the shape or the
      colour of a product, because the person who opens the parcel will notice before you do. If something is damaged, I would
      rather ask for another sample.

      The series has thirty-three frames. The one shown here was taken shortly after two in the afternoon, when the sun came
      around the corner of the house opposite and stayed for eleven minutes.`}
  ],
  noa:[
    {title:'Signs for an allotment garden',image:'signs.png',visible:true,description:text`
      The allotment garden behind my street has eighty-four plots, one gate and a habit of losing visitors. Last spring I
      offered to make new signs in exchange for a share of the plums, and it became the first project I finished on my own after
      leaving the print shop.

      I spent two Saturdays walking with people who had never been there and writing down where they stopped. Almost everyone got
      lost at the same corner, next to the water tank, where four paths meet and all of them look private. The old signs had the
      plot numbers on them, but a number does not help when you do not know whether they go up or down.

      The new system has three parts. A map at the gate shows the four paths in four colours. A post at every junction shows only
      what lies ahead, never the whole list. And each plot has a small plate with its number and a picture of something that grew
      there when we made it, so children can find the pumpkin plot without reading.

      I cut the stencils by hand and painted the plates with a group of gardeners over one weekend. The wood is larch, which turns
      grey and does not need varnish. The colours were chosen so that a colour-blind gardener could tell them apart, and he
      tested them himself from the bench near the compost. We changed the red twice.

      The whole job cost less than three hundred in material, and everything can be repaired with a brush and the stencils, which
      hang in the shed. Nobody has asked me for directions since June. The one thing I would do differently is the map, which is
      too low for tall people and too high for children, so now it has a bench in front of it.

      I show this project to clients with a small budget and a practical problem. The useful part was the walking.`}
  ]
};

// jobs[n].with is hired. confirm holds the public words the client signs.
export const jobs = [
  {client:'fennel',with:'mika',title:'Spring catalogue SP-27, unannounced',skill:'Illustration',amount:'1.4',brief:catalogue,
    milestones:['Pencil layouts for all pages','Twelve plants in ink','Opening spread'],
    delivery:'All thirteen drawings are in the shared folder, line and second colour on separate layers. The tomato has the split skin you asked for. The calm area on the spread is a little larger than a third, because the window needed room.',
    confirm:{title:'Thirteen ink drawings for a printed seed catalogue',work:'Botanical illustration',period:'October 2026'},state:'shown'},
  {client:'fennel',with:'mika',title:'Tram depot market, second try after the other agency',skill:'Illustration',amount:'0.8',brief:market,
    milestones:['Two ideas','Developed sketch','Separated print files'],
    delivery:'Three separations at final size, the version without text for the entrance sign and a test print in real colours. The snail is under the third pot from the left.',
    confirm:{title:'Poster for a spring plant market',work:'Illustration and lettering for risograph print',period:'November 2026'},state:'shown'},
  {client:'harbor',with:'mika',title:'Programme sheet, replace the 2019 one',skill:'Illustration',amount:'0.65',brief:schedule,
    milestones:['Nine drawings','Finished sheet'],
    delivery:'The sheet, nine vector drawings and the editable file for your volunteers. I tested the small sizes by taping them to a fridge and stepping back.',
    confirm:{title:'Nine drawings and a wall sheet for a radio schedule',work:'Illustration and layout',period:'November 2026'},state:'shown'},
  {client:'harbor',with:'tai',title:'Cover for the storm series',skill:'Product photography',amount:'0.35',brief:cover,
    milestones:['Square and wide crops'],
    delivery:'Square, wide and print files. The lamp is a torch behind tracing paper.',
    confirm:{title:'Cover photograph for a radio series',work:'Still life photography',period:'November 2026'},state:'withdrawn'},
  {client:'fennel',with:'noa',title:'Subscriber booklet, December',skill:'Layout',amount:'0.5',brief:booklet,
    milestones:['Two sample spreads','Print file'],
    delivery:'Print PDF with bleed and the working file. I moved the page numbers to the outer margin, above the thumb.',
    confirm:{title:'Layout of a 32-page bilingual booklet',work:'Typesetting for print',period:'December 2026'},state:'offered'},
  {client:'juniper',with:'mika',title:'Juniper branch for the winter tin, test run',skill:'Illustration',amount:'0.3',state:'accepted',milestones:['One drawing'],
    brief:text`
      Before we redo all our labels we want to try one drawing on a real tin. It is the juniper branch from our best-seller,
      redrawn so that it still looks like ours but prints cleanly on matt paper. We will run fifty tins and sell them at the
      December market.

      Please keep the direction of the branch and the number of berries, because customers have opinions about both. Everything
      else can change. One sketch, one round of comments and one final file are enough.`,
    delivery:'The branch with nine berries, as before. Vector file and a flat picture for your shop page. I left a little more space under the stem so the batch number fits.'}
];

export const open = [
  {client:'juniper',title:'Labels for twenty teas and spice mixes',skill:'Illustration',amount:'2.5',brief:labels,apply:{
    mika:['2.4',`The closest job I have done is a seed catalogue for Fennel Press. It had thirteen plants that needed to look like one family, and the client came back a month later for a poster. You can see both confirmed on my profile.

For your labels I would start with the juniper branch, since people already know it, and build the rules for the other nineteen from there. Each blend gets one plant, drawn at the same scale and cut off by the edge of the tin. That makes it easy to add a new one next year.

I can send the first three blends within two weeks of the start and the rest within five weeks after your shelf test.`],
    tai:['2.1',`I usually photograph products, but I also draw, and I think your labels could use cut-out photographs of the real ingredients on a plain ground. It is fast to extend, because a new blend only needs one more picture.

I would shoot all the ingredients in one day so the light matches. The text would stay editable in a simple template.`],
    noa:['1.9',`I spent eight years in a print shop and have prepared hundreds of labels for small producers. I would put most of the effort into the template, so that you can change the small print without calling me, and use a simple pattern for each blend.

I am new to freelancing, so there are no confirmed jobs on my profile yet. I can show you the test sheet I would send to your printer before you decide.`]
  }},
  {client:'juniper',title:'Product photographs for a new tea shop website',skill:'Product photography',amount:'1.8',brief:photos,apply:{}},
  {client:'harbor',title:'Sticker set for the fundraising week',skill:'Illustration',amount:'0.45',apply:{},brief:text`
    In spring we run a fundraising week, and everybody who gives something gets a sheet with six stickers. We had a good
    experience with the drawings on our programme sheet and want something in the same spirit, but the job is open to anyone.

    The six motifs are up to you. They should come from the station and not from radio in general. Ideas from our volunteers
    so far are the broken chair in studio two, the cat that visits during the night programme, the lighthouse that is in fact a
    water tower and a thermos flask with a dent. Please suggest at least two of your own after listening to a few shows.

    The sheet is A6, printed in two colours on vinyl that survives rain, because most of our stickers end up on boats and
    bicycles. Keep a border of two millimetres around each sticker, and avoid thin parts that tear when you peel them off.
    One of the six needs to carry our frequency in numbers that can be read from across a street.

    We will choose from quick sketches first, ten or twelve small ones are fine, and then you finish six. We need the print
    file with cutting lines and each sticker as a separate transparent picture for our website. The print shop has a template
    and a patient person who answers the phone.

    Please tell us in your proposal which of our shows you listened to and what you would draw for it. It does not need to be
    flattering. We can pay the full amount as soon as the files are accepted, and the drawings stay yours to show
    anywhere after the fundraising week starts.

    The week begins on the fourteenth of March, and the sheets need to be in our hands ten days earlier.`}
];
