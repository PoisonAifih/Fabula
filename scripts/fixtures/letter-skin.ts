/** AO3-style trifold letter skin (partial sample; full rules can extend this). */
export const LETTER_SKIN_HTML = `<div class="trifold_letter">
  <div class="letter_cover">
    <div class="letter_cover_stamp"><p><br></p></div>
    <div class="letter_cover_text_top"><p><strong>Ron Weasley</strong><br>Egypt</p></div>
    <div class="letter_cover_text"><p align="center"><strong>Harry Potter</strong><br>4 Privet Drive<br>Little Whinging<br>Surrey</p></div>
  </div>
</div>
<div class="letter_body_card">
  <p>Dear Harry,</p>
  <p>We found a tomb with soup.</p>
</div>`

export const LETTER_SKIN_CSS = `
#workskin { overflow-x: hidden; }
#workskin .trifold_letter {
  position: relative;
  margin: 0 auto;
  font-size: 0;
  font-family: 'Georgia', 'Times New Roman', serif;
  width: 600px;
  height: 240px;
  max-width: 80%;
  min-width: 50%;
  transition: 2s;
  transition-delay: 2s;
  background: linear-gradient(#f5e6c8, #e8d4a8);
  box-shadow: 0 4px 12px rgba(0,0,0,0.2);
  border-radius: 4px;
}
#workskin .trifold_letter:hover { height: 600px; transition: 2s; }
#workskin .letter_cover { position: relative; width: 100%; height: 100%; }
#workskin .letter_cover_stamp {
  position: absolute;
  top: 12px;
  left: 12px;
  width: 64px;
  height: 72px;
  background-image: url(https://cdn.example/stamp.png);
  background-size: cover;
  float: left;
  clear: both;
}
#workskin .letter_cover_stamp p { margin: 0; height: 100%; }
#workskin .letter_cover_text_top {
  position: absolute;
  top: 16px;
  right: 20px;
  font-size: 14px;
  color: #1a5c2a;
  text-shadow: 0 0 1px rgba(0,0,0,0.1);
  text-align: right;
}
#workskin .letter_cover_text {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -40%);
  font-size: 16px;
  color: #1a5c2a;
  width: 60%;
  max-width: 90%;
  display: inline-block;
}
#workskin .letter_cover_text p { margin: 0; font-size: 16px; }
#workskin .letter_body_card {
  position: relative;
  margin: 1.5em auto;
  width: 600px;
  max-width: 80%;
  padding: 1.25em;
  background: #fffaf0;
  border-radius: 4px;
  box-shadow: 0 4px 12px rgba(0,0,0,0.15);
  font-size: 1rem;
}
#workskin .letter_body_card::before {
  content: "";
  display: block;
  height: 4px;
  background: linear-gradient(90deg, #1a5c2a, transparent);
  margin-bottom: 0.75em;
}
@media (max-width: 500px) {
  #workskin .trifold_letter { width: 100%; min-width: 0; }
}
`
