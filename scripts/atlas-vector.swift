import Foundation
import NaturalLanguage
guard let model = NLEmbedding.sentenceEmbedding(for:.english), model.dimension == 512 else {exit(2)}
while let line=readLine() {
    autoreleasepool {
        let text = (try? JSONDecoder().decode(String.self,from:Data(line.utf8))) ?? ""
        guard let v=model.vector(for:text), let peak=v.map({abs($0)}).max(), peak>0 else {
            print("-"); return
        }
        let bytes = v.map { UInt8(bitPattern:Int8(clamping:Int(($0 / peak * 127).rounded()))) }
        print(Data(bytes).base64EncodedString())
    }
    fflush(stdout)
}
